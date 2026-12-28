import cv2


def open_camera(index=0, width=1280, height=720, fps=30):
    """Opens the webcam in the mode that tested best for hand detection:
    default backend, 1280x720 (the sharpest picture). If your computer gets
    slow (FPS under ~12), change width/height to 640 and 480."""
    cap = cv2.VideoCapture(index)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, width)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
    cap.set(cv2.CAP_PROP_FPS, fps)
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return cap