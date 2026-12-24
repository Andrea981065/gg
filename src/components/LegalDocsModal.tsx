import React, { useEffect, useState } from 'react';
import { Download, FileText, Mail, X } from 'lucide-react';
import { LEGAL_DOCUMENTS, LEGAL_OWNER, type LegalDocId } from '../data/legalDocs';

interface LegalDocsModalProps {
  open: boolean;
  initialDocId?: LegalDocId;
  onClose: () => void;
}

export const LegalDocsModal: React.FC<LegalDocsModalProps> = ({
  open,
  initialDocId = 'privacy',
  onClose,
}) => {
  const [activeId, setActiveId] = useState<LegalDocId>(initialDocId);

  useEffect(() => {
    if (open) {
      setActiveId(initialDocId);
    }
  }, [open, initialDocId]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const activeDoc = LEGAL_DOCUMENTS.find((d) => d.id === activeId) || LEGAL_DOCUMENTS[0];

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="legal-modal-title" className="text-base font-bold font-display truncate">
              Documentazione Legale e GDPR
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {LEGAL_OWNER.brand} · {LEGAL_OWNER.product} · {LEGAL_OWNER.email}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi documenti legali"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-slate-50/70 dark:bg-slate-950/50">
          {LEGAL_DOCUMENTS.map((doc) => {
            const active = doc.id === activeDoc.id;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => setActiveId(doc.id)}
                className={`px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {doc.shortLabel}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-6 space-y-6">
          <div className="space-y-1.5 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>Aggiornato al {activeDoc.updatedAt}</span>
              <span aria-hidden="true">·</span>
              <span>{LEGAL_OWNER.brand}</span>
            </div>
            <h3 className="text-xl font-bold font-display text-slate-900 dark:text-slate-100">
              {activeDoc.title}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-[70ch]">
              {activeDoc.subtitle}
            </p>
          </div>

          <div className="space-y-5">
            {activeDoc.sections.map((section) => (
              <section key={section.heading} className="space-y-2">
                <h4 className="text-sm font-semibold text-sky-700 dark:text-sky-400">
                  {section.heading}
                </h4>
                {section.paragraphs.map((p, idx) => (
                  <p
                    key={idx}
                    className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed max-w-[72ch]"
                  >
                    {p}
                  </p>
                ))}
                {section.bullets && section.bullets.length > 0 && (
                  <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-700 dark:text-slate-300 max-w-[72ch]">
                    {section.bullets.map((b, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {b}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-3">
          <a
            href={`mailto:${LEGAL_OWNER.email}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap"
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>{LEGAL_OWNER.email}</span>
          </a>

          <div className="flex items-center gap-2">
            <a
              href={activeDoc.fileUrl}
              download
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Scarica file</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-colors whitespace-nowrap shrink-0"
            >
              Chiudi
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
