import { useEffect, useState, type ReactNode } from 'react';
import type { DroppedProjectFile } from '../types/builder';

const PAGE_SIZE = 50;

interface Props {
  files: DroppedProjectFile[];
  focusId?: string | null;
  children: (file: DroppedProjectFile) => ReactNode;
}

// Keep thousands of inputs and action buttons out of the DOM, especially on mobile.
export function PagedFiles({ files, focusId, children }: Props) {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = query ? files.filter((file) => file.repoPath.toLowerCase().includes(query)) : files;
  const lastPage = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1);
  const current = Math.min(page, lastPage);
  const start = current * PAGE_SIZE;
  const visible = matches.slice(start, start + PAGE_SIZE);

  useEffect(() => {
    // External actions (e.g. Inspect First Error) may select a file on another page.
    if (!focusId || visible.some((file) => file.id === focusId)) return;
    const index = files.findIndex((file) => file.id === focusId);
    if (index >= 0) {
      setSearch('');
      setPage(Math.floor(index / PAGE_SIZE));
    }
  }, [focusId]);

  const button = 'min-h-10 px-3 text-sky-300 disabled:text-slate-500 disabled:cursor-not-allowed';
  return (
    <>
      {(files.length > PAGE_SIZE || search) && (
        <div className="flex flex-wrap items-center gap-2 p-2 text-xs text-slate-300">
          <input
            type="search"
            aria-label="Filter staged files by path"
            placeholder="Filter by path"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(0); }}
            className="min-h-10 min-w-0 flex-auto rounded-md border border-slate-700 bg-[#0B111B] px-3"
          />
          <div className="flex items-center justify-between flex-auto gap-1">
            <button type="button" className={button} disabled={!current} onClick={() => setPage(current - 1)}>
              Previous
            </button>
            <span aria-live="polite" className="tabular-nums">
              {matches.length ? `${start + 1}–${Math.min(start + PAGE_SIZE, matches.length)} of ${matches.length}` : 'No matches'}
            </span>
            <button type="button" className={button} disabled={current === lastPage} onClick={() => setPage(current + 1)}>
              Next
            </button>
          </div>
        </div>
      )}
      {visible.map(children)}
    </>
  );
}
