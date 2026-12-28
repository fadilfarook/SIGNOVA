"""
SIGNOVA Python AI WebSocket Server (ml_server.py)
------------------------------------------------
Receives binary JPEG frames from `frontend/src/lib/signRecognizer.js` over:
    ws://<host>:8000/ws/{call_id}/{participant_id}

Returns predictions directly to the sending browser:
    {"type": "sign_prediction", "gloss": "HELLO", "confidence": 0.94}

The browser then forwards confirmed predictions through the Node.js Socket.IO backend.

Run:
    python -m uvicorn ml_server:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import asyncio
import logging
import math
import os
import threading
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import cv2
import mediapipe as mp
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from mediapipe.tasks.python import BaseOptions, vision

logger = logging.getLogger("uvicorn.error")

HAND_MODEL_PATH = Path(__file__).resolve().parent / "models" / "hand_landmarker.task"

SEQUENCE_LENGTH = 15

SUPPORTED_GLOSSES = (
    "HELLO",
    "YES",
    "NO",
    "OK",
    "I_LOVE_YOU",
    "STOP",
    "WAIT",
)

CLIENT_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CLIENT_ORIGIN", "http://localhost:5173").split(",")
    if origin.strip()
]

# Active WebSocket rooms keyed by call_id -> { participant_id: WebSocket }
rooms: dict[str, dict[str, WebSocket]] = defaultdict(dict)

_hands_lock = threading.Lock()
_hands_detector: Any = None
_hands_initialization_error: str | None = None


def _get_hands_detector():
    global _hands_detector, _hands_initialization_error
    if _hands_detector is None:
        try:
            # IMAGE mode keeps no state between frames. The detector is shared by
            # every participant, so VIDEO tracking would mix up their hands.
            _hands_detector = vision.HandLandmarker.create_from_options(
                vision.HandLandmarkerOptions(
                    base_options=BaseOptions(model_asset_buffer=HAND_MODEL_PATH.read_bytes()),
                    running_mode=vision.RunningMode.IMAGE,
                    num_hands=1,
                    min_hand_detection_confidence=0.6,
                )
            )
            _hands_initialization_error = None
        except Exception as exc:
            _hands_initialization_error = f"Could not load the hand detector: {exc}"
            logger.error(_hands_initialization_error)
            return None
    return _hands_detector


def _close_hands_detector():
    global _hands_detector
    if _hands_detector is not None:
        _hands_detector.close()
        _hands_detector = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _get_hands_detector()
    try:
        yield
    finally:
        _close_hands_detector()


app = FastAPI(title="SIGNOVA ML Sign Recognition Server", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CLIENT_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


async def broadcast_prediction(call_id: str, participant_id: str, result: dict[str, Any]) -> None:
    """
    Preserved room broadcast helper for optional multi-peer room notifications.
    Not used in the direct-return Socket.IO forwarding flow.
    """
    call_room = rooms.get(call_id, {})
    payload = {
        "type": "sign_prediction",
        "participantId": participant_id,
        "gloss": result.get("gloss"),
        "confidence": result.get("confidence"),
    }
    for peer_id, peer_ws in list(call_room.items()):
        if peer_id == participant_id:
            continue
        try:
            await peer_ws.send_json(payload)
        except Exception:
            call_room.pop(peer_id, None)


def _distance(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _finger_states(
    landmarks: list[tuple[float, float, float]],
    handedness_label: str,
) -> dict[str, bool]:
    wrist = landmarks[0]
    palm_scale = max(_distance(wrist, landmarks[9]), 1e-4)

    thumb_tip = landmarks[4]
    thumb_ip = landmarks[3]
    pinky_mcp = landmarks[17]
    thumb_extended = _distance(thumb_tip, pinky_mcp) > _distance(thumb_ip, pinky_mcp) + 0.12 * palm_scale

    if handedness_label == "Right":
        thumb_extended = thumb_extended or (thumb_tip[0] < thumb_ip[0] - 0.08 * palm_scale)
    else:
        thumb_extended = thumb_extended or (thumb_tip[0] > thumb_ip[0] + 0.08 * palm_scale)

    index_up = landmarks[8][1] < landmarks[6][1] and _distance(landmarks[8], wrist) > _distance(landmarks[6], wrist)
    middle_up = landmarks[12][1] < landmarks[10][1] and _distance(landmarks[12], wrist) > _distance(landmarks[10], wrist)
    ring_up = landmarks[16][1] < landmarks[14][1] and _distance(landmarks[16], wrist) > _distance(landmarks[14], wrist)
    pinky_up = landmarks[20][1] < landmarks[18][1] and _distance(landmarks[20], wrist) > _distance(landmarks[18], wrist)

    return {
        "thumb": thumb_extended,
        "index": index_up,
        "middle": middle_up,
        "ring": ring_up,
        "pinky": pinky_up,
    }


def extract_hand_landmarks(frame_bytes: bytes) -> dict[str, Any] | None:
    """
    Decodes a binary JPEG frame and extracts 21 MediaPipe hand landmarks.
    Returns None when no hand is detected.
    """
    if not frame_bytes:
        return None

    np_buffer = np.frombuffer(frame_bytes, dtype=np.uint8)
    bgr_image = cv2.imdecode(np_buffer, cv2.IMREAD_COLOR)
    if bgr_image is None:
        return None

    rgb_image = cv2.cvtColor(bgr_image, cv2.COLOR_BGR2RGB)

    with _hands_lock:
        detector = _get_hands_detector()
        if detector is None:
            return None
        results = detector.detect(
            mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb_image)
        )

    if not results.hand_landmarks:
        return None

    raw_landmarks = results.hand_landmarks[0]
    landmarks = [(lm.x, lm.y, lm.z) for lm in raw_landmarks]

    handedness_label = "Right"
    if results.handedness:
        handedness_label = results.handedness[0][0].category_name

    return {
        "landmarks": landmarks,
        "handedness": handedness_label,
    }


def predict_sign(sequence: list[dict[str, Any]]) -> dict[str, Any] | None:
    """
    Predicts an ASL gloss and confidence score from a sequence of hand landmarks.
    Replace this landmark classifier with Member 3's trained ML sequence model
    (e.g., LSTM / GRU / MLP / scikit-learn) when ready.
    """
    if not sequence:
        return None

    latest = sequence[-1]
    landmarks = latest["landmarks"]
    handedness_label = latest.get("handedness", "Right")

    fingers = _finger_states(landmarks, handedness_label)
    wrist = landmarks[0]
    palm_scale = max(_distance(wrist, landmarks[9]), 1e-4)

    thumb_index_gap = _distance(landmarks[4], landmarks[8]) / palm_scale
    index_middle_gap = _distance(landmarks[8], landmarks[12]) / palm_scale

    if thumb_index_gap < 0.35 and fingers["middle"] and fingers["ring"] and fingers["pinky"]:
        return {"gloss": "OK", "confidence": 0.91}

    if (
        fingers["thumb"]
        and fingers["index"]
        and not fingers["middle"]
        and not fingers["ring"]
        and fingers["pinky"]
    ):
        return {"gloss": "I_LOVE_YOU", "confidence": 0.93}

    if fingers["thumb"] and fingers["index"] and fingers["middle"] and fingers["ring"] and fingers["pinky"]:
        if index_middle_gap > 0.28:
            return {"gloss": "HELLO", "confidence": 0.94}
        return {"gloss": "STOP", "confidence": 0.88}

    if fingers["index"] and not fingers["middle"] and not fingers["ring"] and not fingers["pinky"]:
        return {"gloss": "WAIT", "confidence": 0.86}

    if fingers["index"] and fingers["middle"] and not fingers["ring"] and not fingers["pinky"]:
        return {"gloss": "NO", "confidence": 0.85}

    if not fingers["index"] and not fingers["middle"] and not fingers["ring"] and not fingers["pinky"]:
        return {"gloss": "YES", "confidence": 0.87}

    return None


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "supported_glosses": list(SUPPORTED_GLOSSES),
        "active_calls": len(rooms),
        "hands_ready": _hands_detector is not None,
        "hands_error": _hands_initialization_error,
    }


@app.websocket("/ws/{call_id}/{participant_id}")
async def recognition_socket(websocket: WebSocket, call_id: str, participant_id: str):
    await websocket.accept()
    if _get_hands_detector() is None:
        await websocket.close(code=1011, reason="Hand detector unavailable")
        return
    rooms[call_id][participant_id] = websocket
    sequence: deque[dict[str, Any]] = deque(maxlen=SEQUENCE_LENGTH)

    try:
        while True:
            frame_bytes = await websocket.receive_bytes()
            hand_data = await asyncio.to_thread(extract_hand_landmarks, frame_bytes)

            if hand_data is None:
                sequence.clear()
                await websocket.send_json({"type": "no_hand"})
                continue

            sequence.append(hand_data)

            result = await asyncio.to_thread(predict_sign, list(sequence))

            if result and result.get("gloss"):
                await websocket.send_json({
                    "type": "sign_prediction",
                    "gloss": result["gloss"],
                    "confidence": result["confidence"],
                })
            else:
                await websocket.send_json({"type": "unsupported_sign"})
    except WebSocketDisconnect:
        pass
    finally:
        call_room = rooms.get(call_id)
        if call_room and call_room.get(participant_id) is websocket:
            call_room.pop(participant_id, None)
            if not call_room:
                rooms.pop(call_id, None)
