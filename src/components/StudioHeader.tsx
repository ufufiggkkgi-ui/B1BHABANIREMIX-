import React from 'react';
import { Upload } from 'lucide-react';

interface StudioHeaderProps {
  onUploadClick: () => void;
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({ onUploadClick }) => {
  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0D10]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
        <a
          href="#deck"
          onClick={(e) => {
            e.preventDefault();
            scrollToSection('deck');
          }}
          className="font-display text-lg font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] rounded"
        >
          B1 DJ Pro Studio
        </a>

        <nav
          aria-label="Studio sections"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400"
        >
          <button
            type="button"
            onClick={() => scrollToSection('deck')}
            className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:text-[#00E5B0]"
          >
            Auto-Mix Deck
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('auto-dj-mix')}
            className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:text-[#00E5B0]"
          >
            Auto DJ Mix
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('voice-tag')}
            className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:text-[#00E5B0]"
          >
            Voice Trial
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('export-mp3')}
            className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:text-[#00E5B0]"
          >
            Export MP3
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={onUploadClick}
            className="inline-flex items-center gap-2 rounded-lg bg-[#00E5B0] px-4 py-2 text-sm font-semibold text-[#061410] hover:bg-[#2FFFD0] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0D10]"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Upload Track</span>
          </button>
        </div>
      </div>
    </header>
  );
};
