export default function Header({ mode, onModeChange }) {
  return (
    <header className="app-header">
      <div className="header-inner">
        {/* Logo */}
        <div className="header-logo">
          <div className="logo-mark">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="7.5" />
              <path d="m21 21-4.5-4.5" />
              <path d="M9 13c1-2 3-3 4-2s0 3-2 4-3-1-2-2z" strokeWidth="1.5" />
            </svg>
          </div>
          <div>
            <h1 className="logo-title">Dr Hafiz Research Engine</h1>
            <p className="logo-sub">PubMed &middot; CrossRef &middot; Multi-Domain Scientific Search</p>
          </div>
        </div>

        {/* Mode switcher */}
        <nav className="mode-nav" role="tablist" aria-label="Module switcher">
          <button
            role="tab"
            aria-selected={mode === 'review'}
            className={`mode-tab${mode === 'review' ? ' mode-tab-active' : ''}`}
            onClick={() => onModeChange('review')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
            </svg>
            Scientific Review
          </button>
          <button
            role="tab"
            aria-selected={mode === 'book'}
            className={`mode-tab${mode === 'book' ? ' mode-tab-active' : ''}`}
            onClick={() => onModeChange('book')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z" />
              <path d="M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z" />
            </svg>
            Book Authoring
          </button>
        </nav>

        {mode === 'review' && (
          <div className="header-tags">
            <span className="header-tag">Pharmacology</span>
            <span className="header-tag">Pharmaceutics</span>
            <span className="header-tag">Pharmacognosy</span>
            <span className="header-tag">Phytochemistry</span>
            <span className="header-tag">Biology</span>
          </div>
        )}
        {mode === 'book' && (
          <div className="header-tags">
            <span className="header-tag header-tag-book">Multi-Chapter</span>
            <span className="header-tag header-tag-book">Evidence-Based</span>
            <span className="header-tag header-tag-book">Academic Writing</span>
            <span className="header-tag header-tag-book">Citation Mapping</span>
          </div>
        )}
      </div>
    </header>
  );
}
