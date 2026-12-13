interface DubUnavailableNoticeProps {
  availableAudio: string[];
  onWatchSub: () => void;
}

export function DubUnavailableNotice({ availableAudio, onWatchSub }: DubUnavailableNoticeProps) {
  const hasSub = availableAudio.includes('sub');
  return (
    <div className="kuro-dub-unavailable-notice">
      <span>DUB not available for this episode</span>
      {hasSub && <span>SUB is available.</span>}
      {hasSub && (
        <button type="button" className="kuro-button kuro-button-primary" onClick={onWatchSub}>
          Watch SUB instead
        </button>
      )}
    </div>
  );
}
