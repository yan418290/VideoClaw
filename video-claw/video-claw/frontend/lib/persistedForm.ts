import { Dispatch, SetStateAction, useEffect, useState } from 'react';

/**
 * 页面切换 / 刷新 / 重开浏览器后仍能恢复的表单草稿状态（localStorage）。
 * 用于流水线页：文字输入、已上传素材清单等，离开页面再回来不丢。
 */
export function usePersistedState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === 'undefined') return initial;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) return JSON.parse(raw) as T;
    } catch {
      // 草稿损坏时按初始值处理
    }
    return initial;
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // 存储满/不可用时只保留内存态
    }
  }, [key, value]);

  return [value, setValue];
}

/** TEMP_DIR 上传文件的可回显 URL（经 /api/temp_media 代理）。 */
export function tempMediaUrl(path: string) {
  const name = path.split(/[\\/]/).pop() || '';
  return name ? `/api/temp_media/${encodeURIComponent(name)}` : '';
}
