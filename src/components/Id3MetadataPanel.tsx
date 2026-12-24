import React, { useRef, useState } from 'react';
import {
  DEFAULT_COVER_ART_MIME,
  DEFAULT_COVER_ART_NAME,
  DEFAULT_COVER_ART_SIZE_BYTES,
  DEFAULT_COVER_ART_URL,
  DEFAULT_COVER_VERSION,
  DEFAULT_ID3_METADATA,
  ID3_GENRE_PRESETS,
  Id3Metadata,
  processCoverArtFile,
  stripFileExtension,
} from '../audio/id3Writer';
import {
  AlertCircle,
  Disc3,
  ImagePlus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';

interface Id3MetadataPanelProps {
  metadata: Id3Metadata;
  trackName: string | null;
  djName: string;
  bpm: number;
  onChange: (next: Id3Metadata) => void;
}

export const Id3MetadataPanel: React.FC<Id3MetadataPanelProps> = ({
  metadata,
  trackName,
  djName,
  bpm,
  onChange,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessingArt, setIsProcessingArt] = useState(false);
  const [artError, setArtError] = useState<string | null>(null);
  const [imgLoadFailed, setImgLoadFailed] = useState(false);

  const updateField = <K extends keyof Id3Metadata>(key: K, value: Id3Metadata[K]) => {
    onChange({ ...metadata, [key]: value });
  };

  const handleCoverFile = async (file: File) => {
    setArtError(null);
    setImgLoadFailed(false);
    setIsProcessingArt(true);
    try {
      const processed = await processCoverArtFile(file);
      onChange({
        ...metadata,
        coverArtDataUrl: processed.dataUrl,
        coverArtMime: processed.mime,
        coverArtName: processed.name,
        coverArtSizeBytes: processed.sizeBytes,
      });
    } catch (err) {
      setArtError(err instanceof Error ? err.message : 'Could not process cover art image.');
    } finally {
      setIsProcessingArt(false);
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleCoverFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleCoverFile(file);
    }
  };

  const handleRemoveCover = () => {
    setArtError(null);
    setImgLoadFailed(false);
    onChange({
      ...metadata,
      coverArtDataUrl: null,
      coverArtMime: null,
      coverArtName: null,
      coverArtSizeBytes: 0,
      defaultCoverVersion: DEFAULT_COVER_VERSION,
    });
  };

  const handleUseDefaultCover = () => {
    setArtError(null);
    setImgLoadFailed(false);
    onChange({
      ...metadata,
      coverArtDataUrl: DEFAULT_COVER_ART_URL,
      coverArtMime: DEFAULT_COVER_ART_MIME,
      coverArtName: DEFAULT_COVER_ART_NAME,
      coverArtSizeBytes: DEFAULT_COVER_ART_SIZE_BYTES,
      defaultCoverVersion: DEFAULT_COVER_VERSION,
    });
  };

  const handleResetDefaults = () => {
    setArtError(null);
    setImgLoadFailed(false);
    onChange({
      ...DEFAULT_ID3_METADATA,
      title: trackName ? stripFileExtension(trackName) : '',
      artist: djName.trim() || DEFAULT_ID3_METADATA.artist,
      bpm: bpm ? String(Math.round(bpm)) : '',
    });
  };

  const formatKb = (bytes: number) =>
    bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;

  const previewTitle =
    metadata.title.trim() || (trackName ? stripFileExtension(trackName) : 'Untitled Track');
  const previewArtist = metadata.artist.trim() || djName.trim() || 'Unknown Artist';
  const previewBpm =
    metadata.bpm.trim() || (metadata.autoSyncBpm && bpm ? String(Math.round(bpm)) : '');

  const previewLineParts = [
    previewTitle,
    previewArtist,
    metadata.album.trim(),
    metadata.year.trim(),
  ].filter(Boolean);

  return (
    <section
      id="id3-metadata"
      aria-label="ID3 Metadata and Cover Art Editor"
      className="rounded-xl border border-white/[0.08] bg-[#13161B] p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-white/[0.06] pb-4">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-100">
            05. ID3 Metadata &amp; Cover Art (ID3v2.3)
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Automatically embeds your custom cover art and Unicode tags (Hindi &amp; English) into every exported 320kbps MP3.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            role="switch"
            aria-checked={metadata.enabled}
            onClick={() => updateField('enabled', !metadata.enabled)}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] ${
              metadata.enabled
                ? 'border-[#00E5B0]/50 bg-[#00E5B0]/15 text-[#00E5B0]'
                : 'border-white/15 bg-[#0B0D10] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span>{metadata.enabled ? 'Auto-Embed: On' : 'Auto-Embed: Off'}</span>
          </button>

          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0D10] px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-[#1A1E25] hover:text-zinc-100 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      <div
        className={`grid grid-cols-1 lg:grid-cols-[288px_1fr] gap-6 transition-opacity ${
          metadata.enabled ? 'opacity-100' : 'opacity-50'
        }`}
      >
        {/* Cover Art Uploader Column */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-200">Custom Cover Art</span>
            <span className="font-mono tabular-nums text-zinc-500">
              {metadata.coverArtDataUrl
                ? metadata.coverArtDataUrl === DEFAULT_COVER_ART_URL
                  ? 'B1 Cover · Auto JPEG'
                  : formatKb(metadata.coverArtSizeBytes)
                : 'JPG / PNG / WebP'}
            </span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileInput}
            className="hidden"
          />

          <div
            role="button"
            tabIndex={0}
            aria-label="Upload custom cover art"
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`group relative aspect-video w-full max-w-[320px] mx-auto lg:mx-0 overflow-hidden rounded-lg border border-dashed flex flex-col items-center justify-center text-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] ${
              isDragging
                ? 'border-[#00E5B0] bg-[#00E5B0]/10'
                : metadata.coverArtDataUrl
                ? 'border-white/15 bg-[#0B0D10]'
                : 'border-white/15 bg-[#0B0D10] hover:border-[#00E5B0]/50'
            }`}
          >
            {metadata.coverArtDataUrl && !imgLoadFailed ? (
              <img
                src={metadata.coverArtDataUrl}
                alt={metadata.coverArtName || 'Embedded MP3 cover art preview'}
                referrerPolicy="no-referrer"
                onError={() => setImgLoadFailed(true)}
                className="h-full w-full object-contain bg-[#0B0D10]"
              />
            ) : (
              <div className="px-4 space-y-2">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-[#1A1E25] text-zinc-400 group-hover:text-[#00E5B0] transition-colors">
                  {metadata.coverArtDataUrl ? (
                    <Disc3 className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <ImagePlus className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <div className="text-xs font-medium text-zinc-200">
                  {isProcessingArt ? 'Optimizing image...' : 'Drop cover art or click'}
                </div>
                <div className="text-[11px] text-zinc-500">
                  JPG, PNG, or WebP · Auto-optimized
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 max-w-[320px] mx-auto lg:mx-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isProcessingArt}
              className="flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0D10] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-[#1A1E25] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 text-[#00E5B0]" aria-hidden="true" />
              <span>{metadata.coverArtDataUrl ? 'Replace' : 'Choose Image'}</span>
            </button>

            {metadata.coverArtDataUrl !== DEFAULT_COVER_ART_URL && (
              <button
                type="button"
                onClick={handleUseDefaultCover}
                className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#00E5B0]/35 bg-[#00E5B0]/10 px-3 py-2 text-xs font-medium text-[#00E5B0] hover:bg-[#00E5B0]/20 transition-colors cursor-pointer whitespace-nowrap"
              >
                Use B1 Art
              </button>
            )}

            {metadata.coverArtDataUrl && (
              <button
                type="button"
                onClick={handleRemoveCover}
                aria-label="Remove cover art"
                className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-white/15 bg-[#0B0D10] px-3 py-2 text-xs text-zinc-400 hover:border-red-500/40 hover:text-red-300 transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {metadata.coverArtName && (
            <p className="text-[11px] text-zinc-500 truncate max-w-[320px] mx-auto lg:mx-0">
              {metadata.coverArtName}
            </p>
          )}

          {artError && (
            <div className="flex items-start gap-1.5 text-[11px] text-red-300 max-w-[320px] mx-auto lg:mx-0">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{artError}</span>
            </div>
          )}
        </div>

        {/* Metadata Fields Column */}
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Title */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="id3-title" className="text-xs font-medium text-zinc-300">
                  Track Title (TIT2)
                </label>
                {trackName && (
                  <button
                    type="button"
                    onClick={() => updateField('title', stripFileExtension(trackName))}
                    className="text-[11px] text-[#00E5B0] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Use Song Name
                  </button>
                )}
              </div>
              <input
                id="id3-title"
                type="text"
                value={metadata.title}
                onChange={(e) => updateField('title', e.target.value)}
                placeholder={trackName ? stripFileExtension(trackName) : 'Auto-fills from uploaded track'}
                className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
              />
            </div>

            {/* Artist */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="id3-artist" className="text-xs font-medium text-zinc-300">
                  Artist / DJ Name (TPE1)
                </label>
                {djName.trim() && (
                  <button
                    type="button"
                    onClick={() => updateField('artist', djName.trim())}
                    className="text-[11px] text-[#00E5B0] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Use DJ Name
                  </button>
                )}
              </div>
              <input
                id="id3-artist"
                type="text"
                value={metadata.artist}
                onChange={(e) => updateField('artist', e.target.value)}
                placeholder="e.g. DJ Bhabani Remix"
                className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
              />
            </div>

            {/* Album */}
            <div>
              <label htmlFor="id3-album" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Album / Mixtape (TALB)
              </label>
              <input
                id="id3-album"
                type="text"
                value={metadata.album}
                onChange={(e) => updateField('album', e.target.value)}
                placeholder="e.g. B1 DJ Pro Studio Mix"
                className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
              />
            </div>

            {/* Genre */}
            <div>
              <label htmlFor="id3-genre" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Genre (TCON)
              </label>
              <input
                id="id3-genre"
                type="text"
                list="id3-genre-presets"
                value={metadata.genre}
                onChange={(e) => updateField('genre', e.target.value)}
                placeholder="e.g. DJ Remix"
                className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
              />
              <datalist id="id3-genre-presets">
                {ID3_GENRE_PRESETS.map((genre) => (
                  <option key={genre} value={genre} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {/* Year */}
            <div>
              <label htmlFor="id3-year" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Year (TYER)
              </label>
              <input
                id="id3-year"
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={metadata.year}
                onChange={(e) =>
                  updateField('year', e.target.value.replace(/[^\d]/g, '').slice(0, 4))
                }
                placeholder="2026"
                className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 font-mono tabular-nums text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
              />
            </div>

            {/* Track # */}
            <div>
              <label htmlFor="id3-track" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Track # (TRCK)
              </label>
              <input
                id="id3-track"
                type="text"
                value={metadata.trackNumber}
                onChange={(e) => updateField('trackNumber', e.target.value.slice(0, 10))}
                placeholder="1"
                className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 font-mono tabular-nums text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
              />
            </div>

            {/* BPM */}
            <div>
              <label htmlFor="id3-bpm" className="block text-xs font-medium text-zinc-300 mb-1.5">
                BPM (TBPM)
              </label>
              <input
                id="id3-bpm"
                type="text"
                inputMode="numeric"
                value={metadata.bpm}
                onChange={(e) =>
                  updateField('bpm', e.target.value.replace(/[^\d.]/g, '').slice(0, 6))
                }
                placeholder={bpm ? String(Math.round(bpm)) : '124'}
                className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 font-mono tabular-nums text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
              />
            </div>

            {/* Publisher */}
            <div>
              <label htmlFor="id3-publisher" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Studio (TPUB)
              </label>
              <input
                id="id3-publisher"
                type="text"
                value={metadata.publisher}
                onChange={(e) => updateField('publisher', e.target.value)}
                placeholder="B1 DJ Pro"
                className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
              />
            </div>
          </div>

          {/* Comment */}
          <div>
            <label htmlFor="id3-comment" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Comment / Credits (COMM)
            </label>
            <input
              id="id3-comment"
              type="text"
              value={metadata.comment}
              onChange={(e) => updateField('comment', e.target.value)}
              placeholder="e.g. Remixed & mastered in B1 DJ Pro Studio"
              className="w-full min-h-[42px] rounded-lg border border-white/[0.1] bg-[#0B0D10] px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
            />
          </div>

          {/* Automation Checkboxes */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1 text-xs text-zinc-300">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={metadata.autoFillFromTrack}
                onChange={(e) => updateField('autoFillFromTrack', e.target.checked)}
                className="h-4 w-4 rounded accent-[#00E5B0]"
              />
              <span>Auto-fill title when a new song is uploaded</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={metadata.autoSyncBpm}
                onChange={(e) => updateField('autoSyncBpm', e.target.checked)}
                className="h-4 w-4 rounded accent-[#00E5B0]"
              />
              <span>Auto-sync BPM from scanner</span>
            </label>
          </div>
        </div>
      </div>

      {/* Live Preview Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-t border-white/[0.06] pt-3.5 text-xs">
        <div className="min-w-0 truncate text-zinc-300">
          <span className="text-zinc-500 mr-2">MP3 Tag Preview:</span>
          <span className="font-medium text-zinc-100">
            {previewLineParts.join(' · ')}
          </span>
          {previewBpm && (
            <span className="ml-2 font-mono tabular-nums text-zinc-400">
              {previewBpm} BPM
            </span>
          )}
        </div>
        <div className="text-zinc-500 whitespace-nowrap shrink-0">
          {!metadata.enabled
            ? 'Embedding skipped on next export'
            : metadata.coverArtDataUrl
            ? 'Saved locally · Cover art & tags ready'
            : 'Saved locally · Text tags ready (no cover art)'}
        </div>
      </div>
    </section>
  );
};
