import { useEffect, useMemo, useRef, useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { BookOpen, CalendarDays, ChevronLeft, ChevronRight, Download, Plus, Search, X } from 'lucide-react';
import { useLocation, useSearch } from 'wouter';
import { useAuth } from '@clerk/react';
import { getListPoemsQueryKey, useListPoems, type Poem } from '@workspace/api-client-react';
import { useAuthorAccess } from '@/hooks/use-author-access';
import { PoemCard } from '@/components/poem-card';
import { BlogIntroduction } from '@/components/blog-introduction';
import { ConfirmDelete, PoemFormDialog } from '@/components/poem-dialogs';
import { ArchiveSidebar, type ArchiveSel } from '@/components/archive-sidebar';
import { Notice, PoemSkeleton, pillBtn } from '@/components/states';
import { usePoemActions } from '@/hooks/use-poem-actions';
import { useMeta } from '@/hooks/use-meta';
import { archiveFromPoems, buildArchive, dateKey, errMsg, MONTHS, norm, readCachedPoems, writeCachedPoems } from '@/lib/poems';

const PAGE_SIZE = 15;

function downloadBackupTxt(poems: Poem[]) {
  const lines = [
    'FLAVIO NHOATO — VERSOS DO TEMPO',
    `Backup completo (${poems.length} textos) — ${new Date().toLocaleDateString('pt-BR')}`,
    '='.repeat(64),
    '',
  ];
  for (const p of poems) {
    lines.push(p.title.toUpperCase());
    lines.push(`Data: ${dateKey(p.createdAt)}`);
    lines.push('-'.repeat(40));
    lines.push(p.content);
    lines.push('');
    lines.push('='.repeat(64));
    lines.push('');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `versos-do-tempo-backup-${new Date().toISOString().slice(0, 10)}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

function openPrintableBook(poems: Poem[]) {
  const win = window.open('', '_blank');
  if (!win) return;
  const esc = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const toc = poems
    .map((p, i) => `<li><span>${String(i + 1).padStart(2, '0')}. ${esc(p.title)}</span><span>${dateKey(p.createdAt)}</span></li>`)
    .join('');
  const chapters = poems
    .map(
      (p) => `
      <article class="chapter">
        <h2>${esc(p.title)}</h2>
        <div class="meta">${dateKey(p.createdAt)}</div>
        <div class="body">${esc(p.content).replaceAll('\n', '<br/>')}</div>
      </article>`,
    )
    .join('');
  win.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"/>
    <title>Flavio Nhoato — Versos do Tempo</title>
    <style>
      body{font-family:Georgia,serif;color:#1f1a14;max-width:680px;margin:40px auto;padding:0 24px;line-height:1.8;}
      .cover{text-align:center;padding:120px 0 140px;page-break-after:always;}
      .cover h1{font-size:40px;margin:0 0 12px;} .cover p{color:#665c4e;font-size:16px;}
      .toc{page-break-after:always;} .toc h2{font-size:22px;border-bottom:1px solid #ccc;padding-bottom:8px;}
      .toc ul{list-style:none;padding:0;} .toc li{display:flex;justify-content:space-between;padding:4px 0;font-size:13px;border-bottom:1px dotted #ddd;}
      .chapter{page-break-after:always;padding-top:20px;} .chapter h2{font-size:26px;margin:0 0 6px;}
      .meta{font-size:12px;color:#776c5d;margin-bottom:24px;} .body{font-size:15px;}
      @media print{button{display:none!important;}}
    </style></head><body>
    <button onclick="window.print()" style="position:fixed;top:16px;right:16px;padding:10px 16px;background:#2a2319;color:#fff;border:0;border-radius:6px;cursor:pointer;">Salvar / Imprimir PDF</button>
    <section class="cover"><h1>Versos do Tempo</h1><p>Flavio Nhoato</p><p>${poems.length} textos reunidos</p></section>
    <section class="toc"><h2>Índice</h2><ul>${toc}</ul></section>
    ${chapters}
  </body></html>`);
  win.document.close();
}

type RowProps = { poem: Poem; index: number; total: number; busy: boolean; onMove: (i: number, d: -1 | 1) => void; onCommit: () => void; onEdit: (p: Poem) => void; onDelete: (p: Poem) => void };

function Row({ poem, index, total, busy, onMove, onCommit, onEdit, onDelete }: RowProps) {
  const controls = useDragControls();
  return (
    <Reorder.Item value={poem} dragListener={false} dragControls={controls} onDragEnd={onCommit} className="list-none" whileDrag={{ scale: 1.015, zIndex: 10 }}>
      <PoemCard poem={poem} index={index} canEdit onEdit={() => onEdit(poem)} onDelete={() => onDelete(poem)}
        reorder={{ onUp: () => onMove(index, -1), onDown: () => onMove(index, 1), disableUp: index === 0, disableDown: index === total - 1, busy, onHandleDown: (e) => controls.start(e) }} />
    </Reorder.Item>
  );
}

export default function Blog() {
  const [location, setLocation] = useLocation();
  useMeta('Flavio Nhoato — Versos do Tempo | Textos', 'Blog de textos de Flavio Nhoato: textos para ler com calma, compartilhar e guardar.', !location.startsWith('/poema/'));
  const search = useSearch();
  const { isSignedIn } = useAuth();
  const cachedPoems = useMemo(() => readCachedPoems(), []);
  const list = useListPoems({
    query: {
      queryKey: getListPoemsQueryKey(),
      initialData: cachedPoems,
      initialDataUpdatedAt: 0,
      refetchInterval: isSignedIn ? false : 300_000,
    },
  });
  const [slowLoad, setSlowLoad] = useState(false);
  useEffect(() => {
    if (!list.isLoading) { setSlowLoad(false); return; }
    const t = window.setTimeout(() => setSlowLoad(true), 4000);
    return () => window.clearTimeout(t);
  }, [list.isLoading]);
  const info = useAuthorAccess();
  const act = usePoemActions();
  const canEdit = !!info.data?.canEdit;
  const [order, setOrder] = useState<Poem[]>([]);
  const orderRef = useRef<Poem[]>([]);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<ArchiveSel>({});
  const [page, setPage] = useState(1);
  const [reorderMode, setReorderMode] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Poem | null>(null);
  const [toDelete, setToDelete] = useState<Poem | null>(null);
  const [formErr, setFormErr] = useState('');
  const [delErr, setDelErr] = useState('');
  const [reorderErr, setReorderErr] = useState('');

  useEffect(() => {
    if (canEdit && new URLSearchParams(search).get('novo') === '1') {
      setEditing(null); setFormErr(''); setFormOpen(true);
      setLocation('/autor', { replace: true });
    }
  }, [search, canEdit, setLocation]);

  useEffect(() => {
    if (list.data) {
      const s = [...list.data].sort((a, b) => a.position - b.position);
      setOrder(s);
      orderRef.current = s;
      if (list.dataUpdatedAt > 0) writeCachedPoems(s);
    }
  }, [list.data, list.dataUpdatedAt]);

  const filtering = q.trim() !== '' || !!sel.year;
  const shown = useMemo(() => {
    const nq = norm(q.trim());
    return order.filter((p) => {
      if (nq && !norm(p.title + ' ' + p.content).includes(nq)) return false;
      const [y, m, d] = dateKey(p.createdAt).split('-');
      if (sel.year && sel.year !== y) return false;
      if (sel.month && sel.month !== m) return false;
      if (sel.day && sel.day !== d) return false;
      return true;
    });
  }, [order, q, sel]);

  // Reset to page 1 when search or date filter changes
  useEffect(() => {
    setPage(1);
  }, [q, sel]);

  const totalPages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedShown = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return shown.slice(start, start + PAGE_SIZE);
  }, [shown, safePage]);

  const tree = useMemo(
    () => buildArchive(info.data?.archive ?? archiveFromPoems(order)),
    [info.data, order],
  );
  const canDrag = canEdit && reorderMode && !filtering && order.length > 1;

  const commit = () => {
    setReorderErr('');
    act.reorder.mutate({ data: { ids: orderRef.current.map((p) => p.id) } }, { onError: (e) => { setReorderErr('Não foi possível guardar a nova ordem. ' + errMsg(e)); } });
  };
  const live = (next: Poem[]) => { orderRef.current = next; setOrder(next); };
  const move = (i: number, d: -1 | 1) => {
    const next = [...orderRef.current]; const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    live(next); commit();
  };

  const openNew = () => { setEditing(null); setFormErr(''); setFormOpen(true); };
  const openEdit = (p: Poem) => { setEditing(p); setFormErr(''); setFormOpen(true); };
  const submit = (data: { title: string; content: string }) => {
    setFormErr('');
    const opts = { onSuccess: () => { setFormOpen(false); if (!editing) { setQ(''); setSel({}); setPage(1); } }, onError: (e: unknown) => setFormErr(errMsg(e)) };
    if (editing) act.update.mutate({ id: editing.id, data }, opts); else act.create.mutate({ data }, opts);
  };
  const confirmDel = () => {
    if (!toDelete) return;
    setDelErr('');
    act.remove.mutate({ id: toDelete.id }, { onSuccess: () => setToDelete(null), onError: (e) => setDelErr(errMsg(e)) });
  };

  const goToPage = (nextPage: number) => {
    setPage(nextPage);
    document.getElementById('poemas')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      <BlogIntroduction />
      {order.some(p => p.isExample) && <p className="ed-disclaimer" data-testid="text-demo-note"><span className="ed-demo-dot" aria-hidden="true" />Os poemas marcados como “Texto de demonstração” são exemplos e não são de autoria de Flavio.</p>}
      <div className="ed-main">
        <aside className="ed-archive-wrap" id="arquivo">
          <div className="ed-archive"><ArchiveSidebar tree={tree} sel={sel} onSelect={setSel} /></div>
          <details className="ed-mobile-archive" open={!!sel.year || undefined}>
            <summary><span><CalendarDays size={14} aria-hidden="true" />Arquivo de datas{sel.year ? ' · filtro ativo' : ''}</span><span className="ed-count">{info.data?.total ?? (order.length || '…')} textos</span></summary>
            <ArchiveSidebar tree={tree} sel={sel} onSelect={setSel} />
          </details>
        </aside>
        <section className="ed-feed" id="poemas" aria-labelledby="ed-feed-title">
          <div className="ed-feed-header">
            <div className="ed-feed-heading">
              <div className="ed-feed-overline ed-mono">Um acervo para percorrer</div>
              <h2 id="ed-feed-title">As ideias</h2>
              <p className="ed-feed-count">
                {list.isLoading
                  ? (slowLoad ? 'Acordando o servidor, aguarde um instante…' : 'Abrindo o caderno…')
                  : `${shown.length} ${shown.length === 1 ? 'texto' : 'textos'} nesta seleção${!canDrag && totalPages > 1 ? ` · página ${safePage} de ${totalPages}` : ''}`}
              </p>
            </div>
            <div className="ed-search-wrap">
              <Search className="ed-search-icon" size={16} aria-hidden="true" />
              <label htmlFor="busca" className="sr-only">Buscar poemas</label>
              <input id="busca" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar título ou verso" data-testid="input-search" className="ed-search" />
              {q && <button type="button" onClick={() => setQ('')} aria-label="Limpar busca" className="ed-search-clear" data-testid="button-clear-search"><X size={16} /></button>}
            </div>
          </div>
          {isSignedIn && info.data && !canEdit && <p className="ed-tip" data-testid="text-readonly">Esta conta não tem autorização de autor. A leitura e o compartilhamento continuam disponíveis.</p>}
          {info.isError && <p role="alert" className="ed-tip text-destructive">Não foi possível verificar o acesso às ferramentas. <button type="button" className="underline" onClick={() => info.refetch()}>Tentar novamente</button></p>}
          {canEdit && (
            <div className="ed-author-tools flex-wrap gap-2">
              <button type="button" className="ed-add-nav" onClick={openNew} data-testid="button-add"><Plus size={15}/>Adicionar texto</button>
              <button type="button" className="ed-reader-pill" onClick={() => downloadBackupTxt(order)} disabled={!order.length} title="Baixar backup completo em texto"><Download size={13}/>Backup (.txt)</button>
              <button type="button" className="ed-reader-pill" onClick={() => openPrintableBook(order)} disabled={!order.length} title="Gerar livro formatado para imprimir ou salvar em PDF"><BookOpen size={13}/>Livro (PDF)</button>
              {!filtering && order.length > 1 && (
                <button
                  type="button"
                  className={`ed-reader-pill ${reorderMode ? 'is-active' : ''}`}
                  onClick={() => setReorderMode((v) => !v)}
                  title="Mostrar todos os textos para arrastar e reordenar"
                >
                  {reorderMode ? 'Sair da reordenação' : 'Reordenar textos'}
                </button>
              )}
              <span className="ed-author-badge"><span aria-hidden="true"/>Modo do autor</span>
            </div>
          )}
          {canDrag && <p className="ed-tip">Para mudar a ordem, segure a alça e arraste, ou use as setas.</p>}
          {filtering && <div className="ed-filter-note"><span>{sel.year ? `Arquivo: ${[sel.day, sel.month && MONTHS[Number(sel.month) - 1], sel.year].filter(Boolean).join(' · ')}` : 'Busca ativa'}</span><button type="button" className="ed-small-action" onClick={() => { setQ(''); setSel({}); }} data-testid="button-clear-filters">Limpar busca e datas <X size={12}/></button></div>}
          {canEdit && filtering && order.length > 1 && <p className="ed-tip">A ordem só pode ser mudada sem busca ou filtro de data.</p>}
          {reorderErr && <p role="alert" className="mb-4 text-destructive text-sm" data-testid="text-reorder-error">{reorderErr}</p>}

          {list.isLoading && order.length === 0 ? <PoemSkeleton /> : list.isError && order.length === 0 ? (
            <Notice role="alert" title="Não foi possível abrir os textos" action={<button type="button" className={`${pillBtn} bg-primary text-primary-foreground`} onClick={() => list.refetch()} data-testid="button-retry">Tentar de novo</button>}>{errMsg(list.error)}</Notice>
          ) : order.length === 0 ? (
            <Notice title="O caderno ainda está em branco" action={canEdit ? <button type="button" onClick={openNew} className={`${pillBtn} bg-primary text-primary-foreground`}><Plus size={22} />Adicionar o primeiro texto</button> : undefined}>Quando houver textos, eles aparecerão aqui.</Notice>
          ) : shown.length === 0 ? (
            <Notice title="Nenhum texto encontrado" action={<button type="button" className={`${pillBtn} border border-input`} onClick={() => { setQ(''); setSel({}); }} data-testid="button-clear-filters">Limpar busca e datas</button>}>Tente outra palavra ou outra data.</Notice>
          ) : canDrag ? (
            <Reorder.Group axis="y" values={order} onReorder={live} className="p-0 m-0" aria-label="Poemas reordenáveis">
              {order.map((p, i) => <Row key={p.id} poem={p} index={i} total={order.length} busy={act.reorder.isPending} onMove={move} onCommit={commit} onEdit={openEdit} onDelete={(x) => { setDelErr(''); setToDelete(x); }} />)}
            </Reorder.Group>
          ) : (
            <>
              <div>
                {pagedShown.map((p, i) => (
                  <PoemCard
                    key={p.id}
                    index={(safePage - 1) * PAGE_SIZE + i}
                    poem={p}
                    canEdit={canEdit}
                    onEdit={() => openEdit(p)}
                    onDelete={() => { setDelErr(''); setToDelete(p); }}
                  />
                ))}
              </div>
              {totalPages > 1 && (
                <nav className="ed-pagination" aria-label="Paginação dos textos">
                  <button
                    type="button"
                    className="ed-page-btn"
                    disabled={safePage <= 1}
                    onClick={() => goToPage(safePage - 1)}
                  >
                    <ChevronLeft size={14} /> Anterior
                  </button>
                  <div className="ed-page-numbers">
                    {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((num) => (
                      <button
                        key={num}
                        type="button"
                        className={`ed-page-btn ed-mono ${num === safePage ? 'is-current' : ''}`}
                        aria-current={num === safePage ? 'page' : undefined}
                        onClick={() => goToPage(num)}
                      >
                        {num}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="ed-page-btn"
                    disabled={safePage >= totalPages}
                    onClick={() => goToPage(safePage + 1)}
                  >
                    Próxima <ChevronRight size={14} />
                  </button>
                </nav>
              )}
            </>
          )}
        </section>
      </div>
      <PoemFormDialog open={canEdit && formOpen} onOpenChange={setFormOpen} poem={editing} pending={act.create.isPending || act.update.isPending} error={formErr} onSubmit={submit} />
      <ConfirmDelete poem={canEdit ? toDelete : null} onCancel={() => setToDelete(null)} onConfirm={confirmDel} pending={act.remove.isPending} error={delErr} />
    </>
  );
}
