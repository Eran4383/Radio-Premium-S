import React from 'react';

interface MergeDataModalProps {
  isOpen: boolean;
  cloudFavoritesCount: number;
  localFavoritesCount: number;
  onMergeBoth: () => void;
  onDiscardLocal: () => void;
  onReplaceCloudWithLocal: () => void;
}

const MergeDataModal: React.FC<MergeDataModalProps> = ({
  isOpen,
  cloudFavoritesCount,
  localFavoritesCount,
  onMergeBoth,
  onDiscardLocal,
  onReplaceCloudWithLocal,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="merge-modal-title"
    >
      <div className="bg-bg-secondary rounded-xl shadow-2xl p-6 w-full max-w-sm text-center border border-gray-700/50 animate-fade-in-up">
        <h2 id="merge-modal-title" className="text-xl font-bold text-text-primary mb-2">
          סנכרון מועדפים והגדרות
        </h2>
        <p className="text-sm text-text-secondary mb-4">
          נמצאו רשימות מועדפים שונות בחשבון ובמכשיר זה. בחר איך תרצה לסנכרן:
        </p>

        <div className="grid grid-cols-2 gap-2 mb-5 text-xs">
          <div className="bg-bg-primary rounded-lg p-2.5 border border-gray-700/40">
            <div className="text-text-secondary">בחשבון (ענן)</div>
            <div className="text-lg font-bold text-accent mt-0.5">{cloudFavoritesCount}</div>
            <div className="text-text-secondary">מועדפים</div>
          </div>
          <div className="bg-bg-primary rounded-lg p-2.5 border border-gray-700/40">
            <div className="text-text-secondary">במכשיר זה</div>
            <div className="text-lg font-bold text-text-primary mt-0.5">{localFavoritesCount}</div>
            <div className="text-text-secondary">מועדפים</div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onMergeBoth}
            className="w-full bg-accent hover:bg-accent-hover text-white font-bold py-3 px-4 rounded-lg transition-colors text-sm"
          >
            איחוד מועדפים משני המקורות (מומלץ)
          </button>
          <button
            type="button"
            onClick={onDiscardLocal}
            className="w-full bg-bg-primary hover:bg-accent/20 text-text-primary font-semibold py-2.5 px-4 rounded-lg border border-gray-700/50 transition-colors text-sm"
          >
            טען מהחשבון בלבד ({cloudFavoritesCount})
          </button>
          <button
            type="button"
            onClick={onReplaceCloudWithLocal}
            className="w-full bg-transparent hover:bg-bg-primary text-text-secondary hover:text-text-primary font-medium py-2 px-4 rounded-lg transition-colors text-xs"
          >
            שמור מהמכשיר בלבד ({localFavoritesCount}) · יישמר גיבוי אוטומטי מהענן
          </button>
        </div>
      </div>
    </div>
  );
};

export default MergeDataModal;
