import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowLeft, ChevronLeft, ChevronRight, Clock, Minus, Moon, Plus, Square, Sun, Volume2, X } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { useAuth } from '@clerk/react';
import { getGetPoemQueryKey, getListPoemsQueryKey, useGetPoem, useListPoems } from '@workspace/api-client-react';
import { useAuthorAccess } from '@/hooks/use-author-access';
import { PoemCard } from '@/components/poem-card';
import { ConfirmDelete, PoemFormDialog } from '@/components/poem-dialogs';
import { Notice, PoemSkeleton, pillBtn } from '@/components/states';
import { usePoemActions } from '@/hooks/use-poem-actions';
import { useMeta } from '@/hooks/use-meta';
import { errMsg } from '@/lib/poems';
import { usePoemView } from '@/hooks/use-poem-view';
import { useFontSize } from '@/hooks/use-font-size';
import { useReadingTheme } from '@/hooks/use-reading-theme';

function readingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 180));
}

function splitSpeechChunks(text: string, maxLen = 180): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  const paragraphs = cleaned.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];

  for (const para of paragraphs) {
    if (para.length <= maxLen) {
      chunks.push(para);
      continue;
    }
    const sentences = para.match(/[^.!?;:…]+[.!?;:…]*\s*/g) ?? [para];
    let buf = '';
    for (const raw of sentences) {
      const s = raw.trim();
      if (!s) continue;
      if (buf && buf.length + 1 + s.length <= maxLen) {
        buf += ' ' + s;
      } else {
        if (buf) chunks.push(buf);
        if (s.length <= maxLen) {
          buf = s;
        } else {
          const words = s.split(/\s+/);
          let wBuf = '';
          for (const w of words) {
            if (wBuf && wBuf.length + 1 + w.length > maxLen) {
              chunks.push(wBuf);
              wBuf = w;
            } else {
              wBuf = wBuf ? `${wBuf} ${w}` : w;
            }
          }
          buf = wBuf;
        }
      }
    }
    if (buf) chunks.push(buf);
  }
  return chunks;
}

function pickPtBrVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  return (
    voices.find((v) => v.lang.toLowerCase() === 'pt-br') ??
    voices.find((v) => v.lang.toLowerCase().startsWith('pt-br')) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('pt')) ??
    null
  );
}

export default function PoemPage({ poemId }: { poemId: string }) {
  const id = Number(poemId);
  const valid = Number.isInteger(id) && id > 0;
  const [, setLoc] = useLocation();
  const poemQ = useGetPoem(id, { query: { enabled: valid, queryKey: getGetPoemQueryKey(id), retry: false, refetchInterval: 60000 } });
  const listQ = useListPoems({ query: { queryKey: getListPoemsQueryKey(), staleTime: 60000 } });
  const info = useAuthorAccess();
  const { isSignedIn } = useAuth();
  const f = useFontSize();
  const { isSepia, toggle: toggleTheme } = useReadingTheme();
  const close = () => {
    stopSpeech();
    setLoc(isSignedIn ? '/autor' : '/', { replace: true });
  };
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
  const [speaking, setSpeaking] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const speechSessionRef = useRef(0);
  const speechTimerRef = useRef<number | null>(null);
  const activeUtterRef = useRef<SpeechSynthesisUtterance | null>(null);

  const stopSpeech = () => {
    speechSessionRef.current += 1;
    if (speechTimerRef.current != null) {
      window.clearTimeout(speechTimerRef.current);
      speechTimerRef.current = null;
    }
    activeUtterRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending || synth.paused) {
        synth.cancel();
      }
    }
    setSpeaking(false);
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

  // Reset scroll, progress, and speech when changing poem
  useEffect(() => {
    setProgress(0);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    stopSpeech();
    return () => {
      stopSpeech();
    };
  }, [id]);

  const handleScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max <= 0 ? 100 : Math.min(100, Math.round((el.scrollTop / max) * 100)));
  };

  const toggleSpeech = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !poem) return;
    if (speaking) {
      stopSpeech();
      return;
    }
    const chunks = [poem.title.trim(), ...splitSpeechChunks(poem.content)].filter(Boolean);
    if (!chunks.length) return;

    const synth = window.speechSynthesis;
    const wasBusy = synth.speaking || synth.pending;
    stopSpeech();
    const session = speechSessionRef.current;
    const voice = pickPtBrVoice();
    setSpeaking(true);

    const speakAt = (idx: number) => {
      if (speechSessionRef.current !== session) return;
      if (idx >= chunks.length) {
        activeUtterRef.current = null;
        setSpeaking(false);
        return;
      }
      const utter = new SpeechSynthesisUtterance(chunks[idx]);
      utter.lang = 'pt-BR';
      if (voice) utter.voice = voice;
      utter.rate = 0.96;
      utter.onend = () => {
        if (speechSessionRef.current !== session) return;
        speechTimerRef.current = window.setTimeout(() => speakAt(idx + 1), 35);
      };
      utter.onerror = () => {
        if (speechSessionRef.current !== session) return;
        activeUtterRef.current = null;
        setSpeaking(false);
      };
      activeUtterRef.current = utter;
      try {
        synth.resume();
      } catch {
        // ignore
      }
      synth.speak(utter);
    };

    // Call synchronously on fresh click (required by iOS/Android gesture policy);
    // only wait briefly if we just cancelled an in-flight utterance.
    if (wasBusy) {
      speechTimerRef.current = window.setTimeout(() => speakAt(0), 60);
    } else {
      speakAt(0);
    }
  };

  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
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
              {canSpeak && poem && (
                <button
                  type="button"
                  onClick={toggleSpeech}
                  className={`ed-reader-pill ${speaking ? 'is-active' : ''}`}
                  aria-label={speaking ? 'Parar leitura em voz alta' : 'Ouvir texto'}
                >
                  {speaking ? <><Square size={11} /> Parar</> : <><Volume2 size={13} /> Ouvir</>}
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
          <div className="ed-reader-body" ref={bodyRef} onScroll={handleScroll}>
            {!valid || poemQ.isError ? (
              <Notice role="alert" title="Texto não encontrado" action={<div className="flex gap-3 justify-center flex-wrap">{valid && <button type="button" className={`${pillBtn} border border-input`} onClick={() => poemQ.refetch()} data-testid="button-retry">Tentar de novo</button>}<Link href="/" className={`${pillBtn} bg-primary text-primary-foreground`}>Ver os textos</Link></div>}>Este endereço não leva a nenhum texto, ou ele foi removido.</Notice>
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
