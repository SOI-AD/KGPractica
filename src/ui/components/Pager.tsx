import { useState, type ReactNode } from "react";
import { Button } from "./Button";

/**
 * Pages of a long list (DESIGN §11: a screen shows a manageable amount). `reset` names the
 * list's filters and sort: when it changes, the first page shows again. The page is kept in
 * range when the list gets shorter.
 */
export function usePages<T>(items: readonly T[], perPage: number, reset = "") {
  const [page, setPage] = useState(0);
  const [seen, setSeen] = useState(reset);
  if (seen !== reset) {
    // Adjusting state while rendering, as React recommends instead of an effect.
    setSeen(reset);
    setPage(0);
  }
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const current = Math.min(page, pages - 1);
  return {
    visible: items.slice(current * perPage, (current + 1) * perPage),
    page: current,
    pages,
    setPage,
    /** "21–40 of 75", for a caption; empty when everything fits on one page. */
    range:
      pages > 1
        ? `${String(current * perPage + 1)}–${String(Math.min(items.length, (current + 1) * perPage))} of ${String(items.length)}`
        : "",
  };
}

/** Previous and Next with "Page 2 of 4". Renders nothing when there is one page. */
export function Pager({
  page,
  pages,
  onPage,
  name,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
  /** What is paged, as in "Students": the navigation is named "Students pages". */
  name: string;
}) {
  if (pages < 2) return null;
  return (
    <nav className="pager" aria-label={`${name} pages`}>
      <Button disabled={page === 0} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <span role="status">
        Page {page + 1} of {pages}
      </span>
      <Button disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
}

/** A list with its pager, for lists shown inside a condition (where a hook cannot be called). */
export function Paged<T>({
  items,
  perPage,
  name,
  reset = "",
  children,
}: {
  items: readonly T[];
  perPage: number;
  name: string;
  reset?: string;
  children: (visible: T[]) => ReactNode;
}) {
  const p = usePages(items, perPage, reset);
  return (
    <>
      {children(p.visible)}
      <Pager page={p.page} pages={p.pages} onPage={p.setPage} name={name} />
    </>
  );
}
