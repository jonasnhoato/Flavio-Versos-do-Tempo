import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  Sun,
  Volume2,
  X,
} from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { useAuth } from '@clerk/react';
import { getGetPoemQueryKey, getListPoemsQueryKey, useGetPoem, useListPoems } from '@workspace/api-client-react';
import { useAuthorAccess } from '@/hooks/use-author-access';
import { PoemCard } from '@/components/poem-card';
import { ConfirmDelete, PoemFormDialog } from '@/components/poem-dialogs';
import { Notice, PoemSkeleton, pillBtn } from '@/components/states';
import { usePoemActions } from '@/hooks/use-poem-actions';
import { useMeta } from '@/hooks/use-meta';
import { errMsg, readCachedPoems } from '@/lib/poems';
import { usePoemView } from '@/hooks/use-poem-view';
import { useFontSize } from '@/hooks/use-font-size';
import { useReadingTheme } from '@/hooks/use-reading-theme';

const RATES = [1, 1.15, 1.25, 0.9] as const;

function readingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 180));
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function PoemPage({ poemId }: { poemId: string }) {
  const id = Number(poemId);
  const valid = Number.isInteger(id) && id > 0;
  const [, setLoc] = useLocation();
  const listQ = useListPoems({ query: { queryKey: getListPoemsQueryKey(), staleTime: 60000 } });
  const seedPoem = useMemo(
    () => (valid ? (listQ.data ?? readCachedPoems())?.find((p) => p.id === id) : undefined),
    [listQ.data, id, valid],
  );
  const poemQ = useGetPoem(id, {
    query: {
      enabled: valid,
      queryKey: getGetPoemQueryKey(id),
      initialData: seedPoem,
      initialDataUpdatedAt: 0,
      refetchInterval: 300_000,
    },
  });
  const info = useAuthorAccess();
  const { isSignedIn } = useAuth();
  const f = useFontSize();
  const { isSepia, toggle: toggleTheme } = useReadingTheme();
  const act = usePoemActions();
  const poem = poemQ.data;
  const view = usePoemView(id, valid && !!poem);
  useMeta(
    poem ? `${poem.title} — Flavio Nhoato, Versos do Tempo` : 'Texto — Flavio Nhoato, Versos do Tempo',
    poem ? poem.content.replace(/\s+/g, ' ').slice(0, 150) : 'Leia um texto de Flavio Nhoato — Versos do Tempo.',
  );

  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [err, setErr] = useState('');
  const [progress, setProgress] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Mini Player state (real HTML5 <audio> backed by /api/poems/:id/audio)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioErr, setAudioErr] = useState('');
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIdx, setRateIdx] = useState(0);
  const [audioSrc, setAudioSrc] = useState('');

  const audioUrl = useMemo(() => {
    if (!valid) return '';
    const base = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
    return `${base}api/poems/${id}/audio`;
  }, [id, valid]);

  const stopAudio = () => {
    const a = audioRef.current;
    if (a) {
      a.pause();
      try {
        a.currentTime = 0;
      } catch {
        // ignore
      }
    }
    setAudioPlaying(false);
    setAudioLoading(false);
    setCurTime(0);
  };

  const close = () => {
    stopAudio();
    setPlayerOpen(false);
    setAudioSrc('');
    setLoc(isSignedIn ? '/autor' : '/', { replace: true });
  };

  const { prevPoem, nextPoem } = useMemo(() => {
    if (!listQ.data || !valid) return { prevPoem: null, nextPoem: null };
    const sorted = [...listQ.data].sort((a, b) => a.position - b.position);
    const idx = sorted.findIndex((p) => p.id === id);
    if (idx < 0) return { prevPoem: null, nextPoem: null };
    return {
      prevPoem: idx > 0 ? sorted[idx - 1] : null,
      nextPoem: idx < sorted.length - 1 ? sorted[idx + 1] : null,
    };
  }, [listQ.data, id, valid]);

  // Reset scroll, reading progress, and audio player when switching poem
  useEffect(() => {
    setProgress(0);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    stopAudio();
    setPlayerOpen(false);
    setAudioSrc('');
    setDuration(0);
    setAudioErr('');
    return () => {
      const a = audioRef.current;
      if (a) a.pause();
    };
  }, [id]);

  // Keep playback rate synced with <audio>
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = RATES[rateIdx];
    }
  }, [rateIdx, audioSrc]);

  const handleScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max <= 0 ? 100 : Math.min(100, Math.round((el.scrollTop / max) * 100)));
  };

  const startOrToggleAudio = () => {
    if (!poem || !audioUrl) return;
    setAudioErr('');
    if (!playerOpen) {
      setPlayerOpen(true);
    }
    const a = audioRef.current;
    if (!a) return;

    if (audioSrc !== audioUrl) {
      setAudioSrc(audioUrl);
      setAudioLoading(true);
      a.src = audioUrl;
      a.playbackRate = RATES[rateIdx];
      a.load();
      a.play().catch(() => {
        setAudioLoading(false);
      });
      return;
    }

    if (a.paused) {
      setAudioLoading(a.readyState < 2);
      a.playbackRate = RATES[rateIdx];
      a.play().catch(() => {
        setAudioLoading(false);
        setAudioErr('Toque em reproduzir para iniciar o áudio.');
      });
    } else {
      a.pause();
    }
  };

  const retryAudio = () => {
    const a = audioRef.current;
    if (!a || !audioUrl) return;
    setAudioErr('');
    setAudioLoading(true);
    const busted = `${audioUrl}?t=${Date.now()}`;
    setAudioSrc(busted);
    a.src = busted;
    a.playbackRate = RATES[rateIdx];
    a.load();
    a.play().catch(() => {
      setAudioLoading(false);
    });
  };

  const seekAudio = (val: number) => {
    const a = audioRef.current;
    if (!a || !Number.isFinite(val)) return;
    a.currentTime = val;
    setCurTime(val);
  };

  const cycleRate = () => {
    setRateIdx((i) => (i + 1) % RATES.length);
  };

  const mins = poem ? readingMinutes(poem.content) : null;

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm" />
        <Dialog.Content className="ed ed-reader-modal" data-testid="dialog-poem-reader">
          <Dialog.Title className="sr-only">{poem?.title ?? 'Leitura do texto'}</Dialog.Title>
          <Dialog.Description className="sr-only">Texto completo. Feche a janela para voltar ao blog.</Dialog.Description>
          <div className="ed-reader-progress-track" aria-hidden="true">
            <div className="ed-reader-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className="ed-reader-top">
            <div className="ed-reader-controls">
              <span className="ed-mono">Leitura completa</span>
              {mins != null && (
                <span className="ed-mono text-[11px] opacity-75 inline-flex items-center gap-1">
                  · <Clock size={11} /> {mins} min
                </span>
              )}
            </div>
            <div className="ed-reader-controls">
              {poem && (
                <button
                  type="button"
                  onClick={startOrToggleAudio}
                  className={`ed-reader-pill ${playerOpen && (audioPlaying || audioLoading) ? 'is-active' : ''}`}
                  aria-label={audioPlaying ? 'Pausar áudio do texto' : 'Ouvir texto'}
                  data-testid="button-listen-poem"
                >
                  {audioLoading ? (
                    <><Loader2 size={13} className="animate-spin" /> Carregando</>
                  ) : audioPlaying ? (
                    <><Pause size={12} /> Pausar</>
                  ) : (
                    <><Volume2 size={13} /> Ouvir</>
                  )}
                </button>
              )}
              <button
                type="button"
                className="ed-icon-button"
                onClick={toggleTheme}
                title={isSepia ? 'Modo escuro' : 'Modo sépia (papel)'}
                aria-label={isSepia ? 'Modo escuro' : 'Modo sépia'}
              >
                {isSepia ? <Moon size={14} /> : <Sun size={14} />}
              </button>
              <button type="button" className="ed-icon-button" onClick={f.dec} disabled={f.i === 0} aria-label="Diminuir letra"><span aria-hidden="true">A</span><Minus size={11} /></button>
              <button type="button" className="ed-icon-button" onClick={f.inc} disabled={f.i === f.max} aria-label="Aumentar letra"><span aria-hidden="true">A</span><Plus size={11} /></button>
              <Dialog.Close className="ed-icon-button" aria-label="Fechar leitura" data-testid="button-close-reader"><X size={20}/></Dialog.Close>
            </div>
          </div>

          <audio
            ref={audioRef}
            preload="none"
            onLoadStart={() => setAudioLoading(true)}
            onCanPlay={() => setAudioLoading(false)}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d)) setDuration(d);
            }}
            onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime)}
            onPlay={() => { setAudioPlaying(true); setAudioLoading(false); setAudioErr(''); }}
            onPause={() => setAudioPlaying(false)}
            onEnded={() => { setAudioPlaying(false); setCurTime(0); }}
            onError={() => {
              setAudioLoading(false);
              setAudioPlaying(false);
              if (audioSrc) setAudioErr('Não foi possível carregar o áudio deste texto.');
            }}
          />

          {playerOpen && poem && (
            <div className="ed-mini-player" role="region" aria-label="Reprodutor de áudio do texto" data-testid="mini-audio-player">
              <button
                type="button"
                className="ed-mp-play"
                onClick={startOrToggleAudio}
                disabled={audioLoading}
                aria-label={audioPlaying ? 'Pausar' : 'Reproduzir'}
              >
                {audioLoading ? <Loader2 size={15} className="animate-spin" /> : audioPlaying ? <Pause size={15} /> : <Play size={15} />}
              </button>
              <div className="ed-mp-center">
                {audioErr ? (
                  <div className="ed-mp-status ed-mp-err">
                    <span>{audioErr}</span>
                    <button type="button" className="ed-mp-retry" onClick={retryAudio}>Tentar de novo</button>
                  </div>
                ) : audioLoading ? (
                  <div className="ed-mp-status">Preparando narração completa…</div>
                ) : (
                  <input
                    type="range"
                    className="ed-mp-range"
                    min={0}
                    max={duration > 0 ? duration : 100}
                    step={0.5}
                    value={Math.min(curTime, duration > 0 ? duration : 100)}
                    onChange={(e) => seekAudio(Number(e.target.value))}
                    aria-label="Posição do áudio"
                  />
                )}
                <div className="ed-mp-times ed-mono">
                  <span>{fmtTime(curTime)}</span>
                  <span>{duration > 0 ? fmtTime(duration) : '--:--'}</span>
                </div>
              </div>
              <button
                type="button"
                className="ed-mp-rate ed-mono"
                onClick={cycleRate}
                title="Velocidade da leitura"
                aria-label={`Velocidade ${RATES[rateIdx]}x`}
              >
                {RATES[rateIdx]}x
              </button>
              <button
                type="button"
                className="ed-mp-close"
                onClick={() => { stopAudio(); setPlayerOpen(false); }}
                aria-label="Fechar reprodutor"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <div className="ed-reader-body" ref={bodyRef} onScroll={handleScroll}>
            {!valid || (poemQ.isError && !poem) ? (
              (() => {
                const errStatus =
                  poemQ.error && typeof poemQ.error === 'object' && 'status' in poemQ.error
                    ? (poemQ.error as { status?: number }).status
                    : undefined;
                const isNotFound = !valid || errStatus === 404;
                return (
                  <Notice
                    role="alert"
                    title={isNotFound ? 'Texto não encontrado' : 'Não foi possível abrir o texto agora'}
                    action={
                      <div className="flex gap-3 justify-center flex-wrap">
                        {valid && <button type="button" className={`${pillBtn} border border-input`} onClick={() => poemQ.refetch()} data-testid="button-retry">Tentar de novo</button>}
                        <Link href="/" className={`${pillBtn} bg-primary text-primary-foreground`}>Ver os textos</Link>
                      </div>
                    }
                  >
                    {isNotFound
                      ? 'Este endereço não leva a nenhum texto, ou ele foi removido.'
                      : 'O servidor pode estar acordando. Toque em "Tentar de novo" em alguns segundos.'}
                  </Notice>
                );
              })()
            ) : poemQ.isLoading || !poem ? <PoemSkeleton /> : (
              <div className="rise">
                <PoemCard poem={poem} full canEdit={!!info.data?.canEdit} onEdit={() => { setErr(''); setEdit(true); }} onDelete={() => { setErr(''); setDel(true); }} />
                {view.error && <p role="status" className="ed-tip">Não foi possível registrar esta visualização. <button type="button" className="underline" onClick={view.retry}>Tentar novamente</button></p>}
              </div>
            )}
          </div>
          <div className="ed-reader-footer">
            <Dialog.Close className="ed-reader-pill" data-testid="link-back"><ArrowLeft size={14}/>Voltar ao blog</Dialog.Close>
            <div className="ed-reader-nav">
              {prevPoem && (
                <Link href={`/poema/${prevPoem.id}`} className="ed-reader-pill" title={prevPoem.title}>
                  <ChevronLeft size={14}/> Anterior
                </Link>
              )}
              {nextPoem && (
                <Link href={`/poema/${nextPoem.id}`} className="ed-reader-pill" title={nextPoem.title}>
                  Próximo <ChevronRight size={14}/>
                </Link>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
      <PoemFormDialog open={!!info.data?.canEdit && edit} onOpenChange={setEdit} poem={poem} pending={act.update.isPending} error={err}
        onSubmit={(data) => act.update.mutate({ id, data }, { onSuccess: () => setEdit(false), onError: (e) => setErr(errMsg(e)) })} />
      <ConfirmDelete poem={del && info.data?.canEdit ? poem ?? null : null} onCancel={() => setDel(false)} pending={act.remove.isPending} error={err}
        onConfirm={() => act.remove.mutate({ id }, { onSuccess: () => { setDel(false); close(); }, onError: (e) => setErr(errMsg(e)) })} />
    </Dialog.Root>
  );
}
