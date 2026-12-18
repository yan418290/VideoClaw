'use client';

import { Info } from 'lucide-react';

type RatioHintModalProps = {
  ratio: string;
  setRatio: (value: '16:9') => void;
  onClose: () => void;
};

export default function RatioHintModal({ ratio, setRatio, onClose }: RatioHintModalProps) {
  return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => onClose()}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-5 shadow-xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <Info className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-gray-800">建议使用 16:9 画幅</h3>
                <p className="mt-1 text-sm leading-relaxed text-gray-500">
                  为了更好的视频效果，建议选择 16:9。当前已选择 {ratio}，仍可继续生成。
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => onClose()}
                className="h-9 rounded-lg border border-gray-200 px-3 text-sm text-gray-600 transition-colors hover:bg-gray-50"
              >
                继续使用 {ratio}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRatio('16:9');
                  onClose();
                }}
                className="primary-cta h-9 rounded-lg px-4 text-sm font-semibold transition-colors"
              >
                改用 16:9
              </button>
            </div>
          </div>
        </div>
  );
}