import React from 'react';
import { Navigate, useParams } from 'react-router-dom';
import VideoCall from './VideoCall';

export default function CallPage({ call, ...callControls }) {
  const { callId } = useParams();
  if (!call || call.callId !== callId) return <Navigate to="/" replace />;

  return <VideoCall call={call} {...callControls} />;
}
