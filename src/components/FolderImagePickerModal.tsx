import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Eye,
  EyeOff,
  FolderOpen,
  Image as ImageIcon,
  Search,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';

export type ImageFormatKey = 'jpg' | 'png' | 'webp' | 'bmp' | 'gif' | 'other';

const FORMAT_LABELS: Record<ImageFormatKey, string> = {
  jpg: 'JPG / JPEG',
  png: 'PNG',
  webp: 'WebP',
  bmp: 'BMP',
  gif: 'GIF',
  other: 'Other',
};

const FORMAT_CODES: Record<ImageFormatKey, number> = {
  jpg: 0,
  png: 1,
  webp: 2,
  bmp: 3,
  gif: 4,
  other: 5,
};

const FORMAT_ORDER: ImageFormatKey[] = ['jpg', 'png', 'webp', 'bmp', 'gif', 'other'];

export function detectImageFormatKey(file: File): ImageFormatKey {
  const name = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg' || /\.(jpe?g|jfif)$/i.test(name)) return 'jpg';
  if (type === 'image/png' || /\.png$/i.test(name)) return 'png';
  if (type === 'image/webp' || /\.webp$/i.test(name)) return 'webp';
  if (type === 'image/bmp' || type === 'image/x-ms-bmp' || /\.bmp$/i.test(name)) return 'bmp';
  if (type === 'image/gif' || /\.gif$/i.test(name)) return 'gif';
  return 'other';
}

function getRelativePath(file: File): string {
  return (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
}

function getSubfolderOf(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx > 0 ? relPath.slice(0, idx) : '(Root)';
}

function formatCompactBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Parse 1-based range strings like "1-500, 1000-1200, 40000" into 0-based indices
 * clamped to [0, maxLen - 1].
 */
function parseRangeIndices(expr: string, maxLen: number): number[] {
  const trimmed = expr.trim();
  if (!trimmed || maxLen <= 0) return [];
  const seen = new Uint8Array(maxLen);
  const out: number[] = [];
  const parts = trimmed.split(/[,;\s]+/).filter(Boolean);
  for (const part of parts) {
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (m) {
      let a = Math.max(1, parseInt(m[1], 10));
      let b = Math.min(maxLen, parseInt(m[2], 10));
      if (a > b) [a, b] = [b, a];
      for (let i = a - 1; i < b; i++) {
        if (!seen[i]) {
          seen[i] = 1;
          out.push(i);
        }
      }
    } else if (/^\d+$/.test(part)) {
      const idx = parseInt(part, 10) - 1;
      if (idx >= 0 && idx < maxLen && !seen[idx]) {
        seen[idx] = 1;
        out.push(idx);
      }
    }
  }
  return out;
}

interface ThumbCellProps {
  file: File;
  enabled: boolean;
}

const LazyImageThumb: React.FC<ThumbCellProps> = React.memo(({ file, enabled }) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setUrl(null);
      return;
    }
    let active = true;
    const objUrl = URL.createObjectURL(file);
    if (active) setUrl(objUrl);
    return () => {
      active = false;
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // ignore
      }
    };
  }, [file, enabled]);

  if (!enabled || !url) {
    return (
      <div className="w-8 h-8 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-slate-400 dark:text-slate-500">
        <ImageIcon className="w-4 h-4" />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={file.name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className="w-8 h-8 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
    />
  );
});

LazyImageThumb.displayName = 'LazyImageThumb';

export interface FolderImagePickerModalProps {
  isOpen: boolean;
  files: File[];
  folderName: string;
  mode: 'add-folder' | 'filter-existing';
  lang: 'en' | 'hi';
  onConfirm: (selectedFiles: File[]) => void;
  onClose: () => void;
}

const PAGE_SIZE = 60;

export const FolderImagePickerModal: React.FC<FolderImagePickerModalProps> = ({
  isOpen,
  files,
  folderName,
  mode,
  lang,
  onConfirm,
  onClose,
}) => {
  const isHi = lang === 'hi';

  // Compact O(N) Uint8Array mask: 40,000 images = only 40 KB RAM!
  const [selectedMask, setSelectedMask] = useState<Uint8Array>(() => new Uint8Array(0));
  const [selectedCount, setSelectedCount] = useState<number>(0);
  const [selectedBytes, setSelectedBytes] = useState<number>(0);

  // Filters
  const [activeFormats, setActiveFormats] = useState<Set<ImageFormatKey>>(
    () => new Set(FORMAT_ORDER)
  );
  const [activeSubfolder, setActiveSubfolder] = useState<string>('__ALL__');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [rangeInput, setRangeInput] = useState<string>('');
  const [rangeNotice, setRangeNotice] = useState<string>('');
  const [showSelectedOnly, setShowSelectedOnly] = useState<boolean>(false);
  const [showThumbs, setShowThumbs] = useState<boolean>(false);
  const [page, setPage] = useState<number>(1);

  const lastClickedFilteredPosRef = useRef<number | null>(null);

  // Precompute lightweight flat metadata once per opened batch
  const meta = useMemo(() => {
    const n = files.length;
    const formatCodes = new Uint8Array(n);
    const relPaths = new Array<string>(n);
    const lowerPaths = new Array<string>(n);
    const subfolders = new Array<string>(n);
    const formatCounts: Record<ImageFormatKey, number> = {
      jpg: 0,
      png: 0,
      webp: 0,
      bmp: 0,
      gif: 0,
      other: 0,
    };
    const subfolderCountMap = new Map<string, number>();
    let totalBytes = 0;

    for (let i = 0; i < n; i++) {
      const f = files[i];
      const fmt = detectImageFormatKey(f);
      formatCodes[i] = FORMAT_CODES[fmt];
      formatCounts[fmt]++;
      const rp = getRelativePath(f);
      relPaths[i] = rp;
      lowerPaths[i] = rp.toLowerCase();
      const sf = getSubfolderOf(rp);
      subfolders[i] = sf;
      subfolderCountMap.set(sf, (subfolderCountMap.get(sf) || 0) + 1);
      totalBytes += f.size;
    }

    const subfolderList = Array.from(subfolderCountMap.entries())
      .map(([path, count]) => ({ path, count }))
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));

    return {
      formatCodes,
      relPaths,
      lowerPaths,
      subfolders,
      formatCounts,
      subfolderList,
      totalBytes,
    };
  }, [files]);

  // Reset selection & filters whenever modal opens with a new batch
  useEffect(() => {
    if (!isOpen) return;
    const n = files.length;
    const initialMask = new Uint8Array(n);
    initialMask.fill(1);
    setSelectedMask(initialMask);
    setSelectedCount(n);
    setSelectedBytes(meta.totalBytes);
    setActiveFormats(new Set(FORMAT_ORDER));
    setActiveSubfolder('__ALL__');
    setSearchQuery('');
    setRangeInput('');
    setRangeNotice('');
    setShowSelectedOnly(false);
    setShowThumbs(n <= 200);
    setPage(1);
    lastClickedFilteredPosRef.current = null;
  }, [isOpen, files, meta.totalBytes]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // Fast O(N) filtered index list (<5ms for 40,000+ images)
  const filteredIndices = useMemo(() => {
    const n = files.length;
    const q = searchQuery.trim().toLowerCase();
    const allFormatsActive = activeFormats.size === FORMAT_ORDER.length;
    const allowedCodeMask = new Uint8Array(6);
    if (!allFormatsActive) {
      activeFormats.forEach((fmt) => {
        allowedCodeMask[FORMAT_CODES[fmt]] = 1;
      });
    }
    const filterSubfolder = activeSubfolder !== '__ALL__';

    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!allFormatsActive && !allowedCodeMask[meta.formatCodes[i]]) continue;
      if (filterSubfolder && meta.subfolders[i] !== activeSubfolder) continue;
      if (showSelectedOnly && !selectedMask[i]) continue;
      if (q && !meta.lowerPaths[i].includes(q)) continue;
      out.push(i);
    }
    return out;
  }, [files.length, activeFormats, activeSubfolder, searchQuery, showSelectedOnly, selectedMask, meta]);

  // Keep page in bounds when filters shrink list
  const totalPages = Math.max(1, Math.ceil(filteredIndices.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageStart = (page - 1) * PAGE_SIZE;
  const visibleSlice = useMemo(
    () => filteredIndices.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredIndices, pageStart]
  );

  // Count how many of the currently filtered rows are selected
  const filteredSelectedCount = useMemo(() => {
    let c = 0;
    for (let i = 0; i < filteredIndices.length; i++) {
      if (selectedMask[filteredIndices[i]]) c++;
    }
    return c;
  }, [filteredIndices, selectedMask]);

  const applyMaskUpdate = (updater: (next: Uint8Array) => void) => {
    setSelectedMask((prev) => {
      const next = new Uint8Array(prev);
      updater(next);
      let count = 0;
      let bytes = 0;
      for (let i = 0; i < next.length; i++) {
        if (next[i]) {
          count++;
          bytes += files[i].size;
        }
      }
      setSelectedCount(count);
      setSelectedBytes(bytes);
      return next;
    });
  };

  const toggleFormatFilter = (fmt: ImageFormatKey) => {
    setActiveFormats((prev) => {
      const next = new Set(prev);
      if (next.has(fmt)) {
        // Don't leave 0 formats checked; if user unchecks last one, restore all
        if (next.size === 1) return new Set(FORMAT_ORDER);
        next.delete(fmt);
      } else {
        next.add(fmt);
      }
      return next;
    });
    setPage(1);
  };

  const selectOnlyFormat = (fmt: ImageFormatKey) => {
    const code = FORMAT_CODES[fmt];
    setActiveFormats(new Set([fmt]));
    applyMaskUpdate((next) => {
      for (let i = 0; i < next.length; i++) {
        next[i] = meta.formatCodes[i] === code ? 1 : 0;
      }
    });
    setPage(1);
  };

  const handleToggleRow = (filteredPos: number, fileIdx: number, shiftKey: boolean) => {
    if (shiftKey && lastClickedFilteredPosRef.current !== null) {
      const start = Math.min(lastClickedFilteredPosRef.current, filteredPos);
      const end = Math.max(lastClickedFilteredPosRef.current, filteredPos);
      const targetVal = selectedMask[fileIdx] ? 0 : 1;
      applyMaskUpdate((next) => {
        for (let p = start; p <= end; p++) {
          next[filteredIndices[p]] = targetVal;
        }
      });
    } else {
      applyMaskUpdate((next) => {
        next[fileIdx] = next[fileIdx] ? 0 : 1;
      });
    }
    lastClickedFilteredPosRef.current = filteredPos;
  };

  const handleSelectAllFiltered = () => {
    applyMaskUpdate((next) => {
      for (let i = 0; i < filteredIndices.length; i++) {
        next[filteredIndices[i]] = 1;
      }
    });
  };

  const handleSelectOnlyFiltered = () => {
    applyMaskUpdate((next) => {
      next.fill(0);
      for (let i = 0; i < filteredIndices.length; i++) {
        next[filteredIndices[i]] = 1;
      }
    });
  };

  const handleDeselectFiltered = () => {
    applyMaskUpdate((next) => {
      for (let i = 0; i < filteredIndices.length; i++) {
        next[filteredIndices[i]] = 0;
      }
    });
  };

  const handleInvertFiltered = () => {
    applyMaskUpdate((next) => {
      for (let i = 0; i < filteredIndices.length; i++) {
        const idx = filteredIndices[i];
        next[idx] = next[idx] ? 0 : 1;
      }
    });
  };

  const handleApplyRange = (replaceMode: boolean) => {
    const positions = parseRangeIndices(rangeInput, filteredIndices.length);
    if (positions.length === 0) {
      setRangeNotice(
        isHi
          ? 'सही रेंज लिखें (उदाहरण: 1-500, 1000-2000)'
          : 'Enter a valid range (e.g. 1-500, 1000-2000)'
      );
      return;
    }
    applyMaskUpdate((next) => {
      if (replaceMode) next.fill(0);
      for (let i = 0; i < positions.length; i++) {
        next[filteredIndices[positions[i]]] = 1;
      }
    });
    setRangeNotice(
      isHi
        ? `${positions.length.toLocaleString()} इमेज रेंज से चुनी गईं`
        : `${positions.length.toLocaleString()} images selected from range`
    );
  };

  const handleConfirmSelection = () => {
    if (selectedCount === 0) return;
    if (selectedCount === files.length) {
      onConfirm(files);
      return;
    }
    const chosen: File[] = [];
    for (let i = 0; i < files.length; i++) {
      if (selectedMask[i]) chosen.push(files[i]);
    }
    onConfirm(chosen);
  };

  const handleConfirmAll = () => {
    onConfirm(files);
  };

  if (!isOpen) return null;

  const availableFormats = FORMAT_ORDER.filter((fmt) => meta.formatCounts[fmt] > 0);
  const hasMultipleSubfolders = meta.subfolderList.length > 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isHi ? 'फोल्डर इमेज सिलेक्टर' : 'Folder Image Selector'}
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-white dark:bg-[#081730] border border-slate-200 dark:border-blue-500/30 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-[#072a66] dark:text-blue-400 shrink-0" />
              <h3 className="text-sm sm:text-base font-bold text-[#172b4d] dark:text-white truncate">
                {mode === 'add-folder'
                  ? isHi
                    ? `फोल्डर से इमेज चुनें — ${folderName}`
                    : `Pick Images from Folder — ${folderName}`
                  : isHi
                    ? 'चुनी हुई इमेज फिल्टर / सिलेक्ट करें'
                    : 'Filter & Pick Specific Images'}
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {isHi
                ? `कुल ${files.length.toLocaleString()} इमेज (${formatCompactBytes(meta.totalBytes)}) · चुनी हुई: ${selectedCount.toLocaleString()} (${formatCompactBytes(selectedBytes)})`
                : `${files.length.toLocaleString()} total images (${formatCompactBytes(meta.totalBytes)}) · Selected: ${selectedCount.toLocaleString()} (${formatCompactBytes(selectedBytes)})`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isHi ? 'बंद करें' : 'Close'}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter Controls */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b1f42]/60 space-y-2.5 shrink-0">
          {/* Row 1: Format Filter Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1 flex items-center gap-1">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {isHi ? 'फॉर्मेट:' : 'Formats:'}
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveFormats(new Set(FORMAT_ORDER));
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap tabular-nums ${
                activeFormats.size === FORMAT_ORDER.length
                  ? 'bg-[#072a66] text-white dark:bg-blue-600'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {isHi ? 'सभी' : 'All'} ({files.length.toLocaleString()})
            </button>
            {availableFormats.map((fmt) => {
              const active = activeFormats.has(fmt) && activeFormats.size < FORMAT_ORDER.length;
              return (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => toggleFormatFilter(fmt)}
                  onDoubleClick={() => selectOnlyFormat(fmt)}
                  title={
                    isHi
                      ? 'फ़िल्टर टॉगल करने के लिए क्लिक करें · सिर्फ यही फॉर्मेट चुनने के लिए डबल-क्लिक करें'
                      : 'Click to toggle filter · Double-click to select only this format'
                  }
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap tabular-nums ${
                    active
                      ? 'bg-[#072a66] text-white dark:bg-blue-600'
                      : activeFormats.has(fmt)
                        ? 'bg-white dark:bg-slate-900 border border-[#072a66]/35 dark:border-blue-400/40 text-[#072a66] dark:text-blue-200 hover:bg-[#e6eefc] dark:hover:bg-slate-800'
                        : 'bg-slate-100 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 line-through'
                  }`}
                >
                  {FORMAT_LABELS[fmt]} ({meta.formatCounts[fmt].toLocaleString()})
                </button>
              );
            })}
          </div>

          {/* Row 2: Search + Subfolder + Range Picker */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
            {/* Filename Search */}
            <div className={hasMultipleSubfolders ? 'md:col-span-4 relative' : 'md:col-span-6 relative'}>
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder={isHi ? 'नाम से खोजें (जैसे IMG_, page1)...' : 'Search filename (e.g. IMG_, page1)...'}
                className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#072a66]/30"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setPage(1);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Subfolder Selector (only if folder has subfolders) */}
            {hasMultipleSubfolders && (
              <div className="md:col-span-3">
                <select
                  value={activeSubfolder}
                  onChange={(e) => {
                    setActiveSubfolder(e.target.value);
                    setPage(1);
                  }}
                  aria-label={isHi ? 'सब-फोल्डर चुनें' : 'Filter by subfolder'}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="__ALL__">
                    {isHi
                      ? `सभी सब-फोल्डर (${meta.subfolderList.length})`
                      : `All Subfolders (${meta.subfolderList.length})`}
                  </option>
                  {meta.subfolderList.map((sf) => (
                    <option key={sf.path} value={sf.path}>
                      {sf.path} ({sf.count.toLocaleString()})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Range Selector */}
            <div className={hasMultipleSubfolders ? 'md:col-span-5 flex items-center gap-1.5' : 'md:col-span-6 flex items-center gap-1.5'}>
              <input
                type="text"
                value={rangeInput}
                onChange={(e) => {
                  setRangeInput(e.target.value);
                  if (rangeNotice) setRangeNotice('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleApplyRange(true);
                }}
                placeholder={isHi ? 'रेंज चुनें: 1-500, 1000-2000' : 'Range: 1-500, 1000-2000'}
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 tabular-nums"
              />
              <button
                type="button"
                onClick={() => handleApplyRange(true)}
                className="px-2.5 py-1.5 rounded-lg bg-[#072a66] hover:bg-[#0a3885] dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition"
              >
                {isHi ? 'सिर्फ रेंज' : 'Pick Range'}
              </button>
              <button
                type="button"
                onClick={() => handleApplyRange(false)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition"
              >
                {isHi ? '+ जोड़ें' : '+ Add'}
              </button>
            </div>
          </div>

          {rangeNotice && (
            <p className="text-[11px] font-medium text-[#072a66] dark:text-blue-300">{rangeNotice}</p>
          )}

          {/* Row 3: Bulk Selection Actions + Thumbnails Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <CheckSquare className="w-3.5 h-3.5 text-[#072a66] dark:text-blue-400" />
                {isHi ? 'दिख रहे सभी चुनें' : 'Select Matching'}
              </button>
              {(activeFormats.size < FORMAT_ORDER.length ||
                activeSubfolder !== '__ALL__' ||
                searchQuery.trim().length > 0) && (
                <button
                  type="button"
                  onClick={handleSelectOnlyFiltered}
                  className="px-2.5 py-1 rounded-md border border-[#072a66]/40 dark:border-blue-400/40 bg-[#e6eefc] dark:bg-blue-950/60 hover:bg-[#d7e5fb] dark:hover:bg-blue-900/60 text-xs font-semibold text-[#072a66] dark:text-blue-200 cursor-pointer whitespace-nowrap"
                >
                  {isHi
                    ? `सिर्फ फ़िल्टर किए (${filteredIndices.length.toLocaleString()}) रखें`
                    : `Keep Only Matching (${filteredIndices.length.toLocaleString()})`}
                </button>
              )}
              <button
                type="button"
                onClick={handleDeselectFiltered}
                className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 text-slate-400" />
                {isHi ? 'सब हटाएँ' : 'Deselect'}
              </button>
              <button
                type="button"
                onClick={handleInvertFiltered}
                className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
              >
                {isHi ? 'उल्टा चुनें' : 'Invert'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowSelectedOnly((v) => !v);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                  showSelectedOnly
                    ? 'bg-[#072a66] text-white dark:bg-blue-600'
                    : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                }`}
              >
                {isHi ? 'सिर्फ चुनी हुई देखें' : 'Selected Only'}
              </button>
              <button
                type="button"
                onClick={() => setShowThumbs((v) => !v)}
                className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                {showThumbs ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                {isHi ? 'प्रीव्यू' : 'Thumbs'}
              </button>
            </div>
          </div>
        </div>

        {/* Windowed Fast List (mounts at most 60 rows at once — 0 lag on 40,000+ images!) */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 min-h-[220px]">
          {filteredIndices.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
              <ImageIcon className="w-8 h-8 text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                {isHi ? 'इस फ़िल्टर से कोई इमेज नहीं मिली' : 'No images match the current filters'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveFormats(new Set(FORMAT_ORDER));
                  setActiveSubfolder('__ALL__');
                  setSearchQuery('');
                  setShowSelectedOnly(false);
                  setPage(1);
                }}
                className="mt-2.5 px-3.5 py-1.5 rounded-lg bg-[#072a66] text-white text-xs font-semibold cursor-pointer"
              >
                {isHi ? 'फ़िल्टर रीसेट करें' : 'Reset Filters'}
              </button>
            </div>
          ) : (
            visibleSlice.map((fileIdx, offset) => {
              const filteredPos = pageStart + offset;
              const file = files[fileIdx];
              const isChecked = selectedMask[fileIdx] === 1;
              const fmtCode = meta.formatCodes[fileIdx];
              const fmtLabel = FORMAT_ORDER[fmtCode].toUpperCase();
              const relPath = meta.relPaths[fileIdx];

              return (
                <div
                  key={`${fileIdx}-${relPath}`}
                  onClick={(e) => handleToggleRow(filteredPos, fileIdx, e.shiftKey)}
                  role="checkbox"
                  aria-checked={isChecked}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      handleToggleRow(filteredPos, fileIdx, e.shiftKey);
                    }
                  }}
                  className={`flex items-center gap-3 px-4 py-2 cursor-pointer select-none transition-colors ${
                    isChecked
                      ? 'bg-[#f4f7fd] dark:bg-[#0d244d]/70 hover:bg-[#eaf1fc] dark:hover:bg-[#112d5e]'
                      : 'bg-white dark:bg-[#081730] hover:bg-slate-50 dark:hover:bg-slate-900/70'
                  }`}
                >
                  <div
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                      isChecked
                        ? 'bg-[#072a66] dark:bg-blue-600 border-[#072a66] dark:border-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                    }`}
                  >
                    {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                  </div>

                  <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 w-12 shrink-0 text-right">
                    #{(filteredPos + 1).toLocaleString()}
                  </span>

                  <LazyImageThumb file={file} enabled={showThumbs} />

                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {file.name}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{fmtLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatCompactBytes(file.size)}</span>
                      {relPath !== file.name && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{meta.subfolders[fileIdx]}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Strip (when > 60 matching images) */}
        {filteredIndices.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0a1b39] text-xs shrink-0">
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              {isHi
                ? `दिख रहे: ${(pageStart + 1).toLocaleString()}–${Math.min(pageStart + PAGE_SIZE, filteredIndices.length).toLocaleString()} / ${filteredIndices.length.toLocaleString()} (इस फ़िल्टर में चुनी हुई: ${filteredSelectedCount.toLocaleString()})`
                : `Showing ${(pageStart + 1).toLocaleString()}–${Math.min(pageStart + PAGE_SIZE, filteredIndices.length).toLocaleString()} of ${filteredIndices.length.toLocaleString()} (${filteredSelectedCount.toLocaleString()} selected here)`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(1)}
                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                «
              </button>
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                {isHi ? 'पिछला' : 'Prev'}
              </button>
              <span className="px-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                {page.toLocaleString()} / {totalPages.toLocaleString()}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                {isHi ? 'अगला' : 'Next'}
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage(totalPages)}
                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed"
              >
                »
              </button>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#081730] shrink-0">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {isHi
              ? 'टिप: लगातार कई इमेज चुनने के लिए Shift + Click करें या ऊपर रेंज लिखें।'
              : 'Tip: Shift + Click to select a range, or type a range above.'}
          </p>
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer whitespace-nowrap"
            >
              {isHi ? 'रद्द करें' : 'Cancel'}
            </button>
            {mode === 'add-folder' && selectedCount !== files.length && (
              <button
                type="button"
                onClick={handleConfirmAll}
                className="px-4 py-2 rounded-lg border border-[#072a66]/35 dark:border-blue-400/40 bg-[#e6eefc] dark:bg-[#0d2754] hover:bg-[#d7e5fb] dark:hover:bg-[#12326b] text-xs sm:text-sm font-bold text-[#072a66] dark:text-blue-100 transition cursor-pointer whitespace-nowrap tabular-nums"
              >
                {isHi
                  ? `सभी जोड़ें (${files.length.toLocaleString()})`
                  : `Add All (${files.length.toLocaleString()})`}
              </button>
            )}
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={handleConfirmSelection}
              className="px-5 py-2 rounded-lg bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] disabled:opacity-45 text-white text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer disabled:cursor-not-allowed whitespace-nowrap tabular-nums"
            >
              {mode === 'add-folder'
                ? isHi
                  ? `चुनी हुई जोड़ें (${selectedCount.toLocaleString()})`
                  : `Add Selected (${selectedCount.toLocaleString()})`
                : isHi
                  ? `चुनी हुई रखें (${selectedCount.toLocaleString()})`
                  : `Keep Selected (${selectedCount.toLocaleString()})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
