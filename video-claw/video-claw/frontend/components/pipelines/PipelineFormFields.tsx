'use client';

import { useState } from 'react';
import { FolderOpen, Loader2, Upload, X } from 'lucide-react';
import clsx from 'clsx';
import { uploadMedia } from '@/lib/workflowApi';
import AssetPicker from '@/components/assets/AssetPicker';
import type { ProviderGroup } from '@/config/models';

export function SelectField({
  label,
  value,
  onChange,
  groups,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  groups: ProviderGroup[];
}) {
  return (
    <label className="flex flex-col gap-1.5 min-w-0">
      <span className="text-[11px] font-medium text-white/50">{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
      >
        {groups.map(group => (
          <optgroup key={group.provider} label={group.label}>
            {group.models.map(model => (
              <option key={model.id} value={model.id}>{model.label}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

export function TextInput({
  label,
  value,
  onChange,
  placeholder,
  required,
  list,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  list?: string;
  hint?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5 min-w-0">
      <span className="text-[11px] font-medium text-white/50">{label}{required ? ' *' : ''}</span>
      <input
        value={value}
        list={list}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
      />
      {hint && <span className="text-[10px] leading-4 text-white/35">{hint}</span>}
    </label>
  );
}

export function MediaUploadField({
  label,
  value,
  onChange,
  accept,
  placeholder,
  required,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  accept: string;
  placeholder: string;
  required?: boolean;
}) {
  const [uploading, setUploading] = useState(false);
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  const assetAccept = accept.includes('video') ? 'video' : accept.includes('audio') ? 'audio' : 'image';

  const handleUpload = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const result = await uploadMedia(file);
      setFilename(result.filename);
      onChange(result.file_path);
    } catch (e: any) {
      setError(e.message || '上传失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <label className="flex flex-col gap-1.5 min-w-0">
      <span className="text-[11px] font-medium text-white/50">{label}{required ? ' *' : ''}</span>
      <div className="flex gap-2">
        <input
          value={value}
          onChange={e => {
            setFilename('');
            onChange(e.target.value);
          }}
          placeholder={placeholder}
          className="h-10 min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
        />
        <div className="relative flex-shrink-0">
          <input
            type="file"
            accept={accept}
            onChange={e => handleUpload(e.target.files?.[0])}
            className="absolute inset-0 opacity-0 cursor-pointer"
            disabled={uploading}
          />
          <button
            type="button"
            className={clsx(
              'h-10 w-10 rounded-lg border flex items-center justify-center transition-colors',
              uploading
                ? 'border-white/[0.06] bg-white/[0.03] text-white/25'
                : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white'
            )}
            title="上传媒体"
            aria-label="上传媒体"
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="h-10 w-10 flex-shrink-0 rounded-lg border border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white flex items-center justify-center transition-colors"
          title="从资产选择"
        >
          <FolderOpen className="w-4 h-4" />
        </button>
        {value && (
          <button
            type="button"
            onClick={() => {
              setFilename('');
              onChange('');
            }}
            className="h-10 w-10 rounded-lg border border-white/10 bg-white/[0.04] text-white/40 hover:bg-white/[0.08] hover:text-[#ff8080] flex items-center justify-center flex-shrink-0"
            title="清除"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      {(filename || error) && (
        <span className={clsx('text-[10px] truncate', error ? 'text-[#ff8080]' : 'text-white/35')}>
          {error || filename}
        </span>
      )}

      <AssetPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        accept={assetAccept}
        title={`选择${label}`}
        onSelect={asset => {
          setError('');
          setFilename(`${asset.id} · ${asset.name}`);
          onChange(asset.path);
          setPickerOpen(false);
        }}
      />
    </label>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  hint,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max?: number;
  hint?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5 min-w-0">
      <span className="text-[11px] font-medium text-white/50">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={e => onChange(Number(e.target.value))}
        className="h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
      />
      {hint && <span className="text-[10px] leading-4 text-white/35">{hint}</span>}
    </label>
  );
}
