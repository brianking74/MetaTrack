
import React from 'react';

interface LayoutProps {
  children: React.ReactNode;
  title: string;
  role: 'employee' | 'admin';
  onRoleSwitch: () => void;
  isSyncing?: boolean;
  // Shown only to dual-role people (own reviews AND team reports):
  // flips between the Manager Hub and their own Team Member Portal.
  roleToggle?: { label: string; onClick: () => void };
}

export const Logo: React.FC<{ light?: boolean }> = ({ light }) => (
  <div className="flex flex-col items-center select-none text-center" style={{ width: 'fit-content' }}>
    <div 
      className={`text-[42px] leading-none tracking-[0.2em] mb-2 ${light ? 'text-[#c87a41]' : 'text-brand-600'}`} 
      style={{ fontFamily: 'Georgia, serif' }}
    >
      METABEV
    </div>
    <div 
      className={`text-[10px] font-bold leading-none tracking-[0.4em] mb-3 uppercase ${light ? 'text-white/60' : 'text-slate-600'}`}
    >
      Passionate F & B Partners
    </div>
    <div 
      className={`text-[10px] font-bold leading-none tracking-[0.4em] uppercase ${light ? 'text-white/40' : 'text-slate-500'}`}
    >
      Since 1989
    </div>
  </div>
);

const Layout: React.FC<LayoutProps> = ({ children, title, role, onRoleSwitch, isSyncing, roleToggle }) => {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-50 py-6 shadow-sm print:hidden">
        <div className="max-w-7xl mx-auto px-4 flex items-center justify-between">
          <div className="flex items-center">
            <Logo />
          </div>
          
          <div className="flex items-center gap-6">
            {isSyncing && (
              <div className="flex items-center gap-2 px-3 py-1 bg-brand-50 text-brand-600 rounded-full border border-brand-100 animate-pulse">
                <div className="w-1.5 h-1.5 rounded-full bg-brand-600"></div>
                <span className="text-[9px] font-bold uppercase tracking-widest">Cloud Syncing</span>
              </div>
            )}
            <nav className="hidden md:flex gap-4">
              <span className="px-4 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200">
                {role === 'employee' ? 'EMPLOYEE PORTAL' : 'MANAGER HUB'}
              </span>
            </nav>
            {roleToggle && (
              <button
                onClick={roleToggle.onClick}
                className="text-xs bg-white hover:bg-slate-50 text-brand-600 border border-brand-200 px-5 py-2.5 rounded font-bold shadow-sm transition-all flex items-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
                {roleToggle.label}
              </button>
            )}
            <button 
              onClick={onRoleSwitch}
              className="text-xs bg-brand-600 hover:bg-brand-700 text-white px-5 py-2.5 rounded font-bold shadow-sm transition-all flex items-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-12">
        <div className="mb-12 print:hidden">
          <h2 className="text-4xl font-bold text-slate-900 tracking-tight">{title}</h2>
          <div className="h-2 w-24 bg-brand-600 mt-4 rounded-full"></div>
        </div>
        {children}
      </main>

      <footer className="bg-white border-t border-slate-200 py-10">
        <div className="max-w-7xl mx-auto px-4 flex justify-center">
          <div className="text-xs font-bold text-slate-400 uppercase tracking-[0.3em]">
            METABEV Employee Portal
          </div>
        </div>
      </footer>
    </div>
  );
};

export default Layout;
