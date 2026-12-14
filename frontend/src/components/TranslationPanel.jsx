import React from 'react';

export default function TranslationPanel({
  enabled,
  onToggle,
  recognizedGesture,
  translatedText,
  confidence,
  history,
  modelAvailable = false,
  signError = '',
}) {
  return (
    <section className="translation-card" aria-label="Sign language translation">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">ACCESSIBILITY</p>
          <h3>Sign translation</h3>
        </div>
        <button className={`switch ${enabled ? 'active' : ''}`} role="switch" aria-checked={enabled} onClick={onToggle} aria-label="Toggle sign language translation">
          <span />
        </button>
      </div>
      <p className="translation-intro">Live gesture recognition and captions will appear here during your call.</p>
      {!enabled ? (
        <div className="translation-off"><span className="translation-icon">✳</span><span>Translation is turned off</span></div>
      ) : (
        <>
          <div className="recognition-result">
            <div className="result-heading"><span>RECOGNIZED GESTURE</span>{confidence != null && <span>{Math.round(confidence * 100)}% confidence</span>}</div>
            <div className="gesture-value">{recognizedGesture || 'Waiting for a gesture…'}</div>
            <div className="result-heading translated-heading">CONVERTED TEXT</div>
            <div className="translated-value">{translatedText || 'Your translation will appear here.'}</div>
          </div>
          <div className="history-heading"><span>RECENT TRANSLATIONS</span><span>{history.length}</span></div>
          <ul className="translation-history">
            {history.length === 0
              ? <li className="history-empty">Your conversation history will appear here.</li>
              : history.slice(0, 5).map((item, index) => (
                <li key={`${item.timestamp || item.text}-${index}`}>
                  <span>{item.text}</span>
                  <time>{item.timestamp ? new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</time>
                </li>
              ))}
          </ul>
        </>
      )}
      <div className="integration-note">
        {signError
          ? signError
          : modelAvailable
            ? 'AI recognition module connected.'
            : 'AI recognition interface ready for Member 3’s vision module.'}
      </div>
    </section>
  );
}
