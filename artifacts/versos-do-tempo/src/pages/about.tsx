import { Link } from 'wouter';
import { useAuthorAccess } from '@/hooks/use-author-access';
import { useMeta } from '@/hooks/use-meta';

export default function About() {
  useMeta(
    'Sobre — Flavio Nhoato, Versos do Tempo',
    'Versos do Tempo é um caderno aberto onde palavras de Flavio Nhoato ganham pouso.',
  );
  const info = useAuthorAccess();
  return (
    <div className="ed-static-page rise">
      <h1 className="font-display text-5xl font-semibold">Sobre</h1>
      <div className="mt-8 space-y-6 text-[15px] leading-[1.85] text-muted-foreground">
        <p>
          <em>Versos do Tempo</em> é um caderno aberto — um lugar silencioso onde palavras de Flavio Nhoato ganham pouso.
        </p>
        <p>
          Entre contos, crônicas e poemas, os textos aqui reunidos nascem do olhar atento para aquilo que quase sempre passa despercebido: uma mesa posta para o esquecimento, o intervalo entre a luz e o silêncio, o peso das escolhas, a travessia dos dias e o mistério de existir entre bilhões. Não há pressa nestas páginas; cada escrito pede o mesmo ritmo com que foi feito — um gole de chá, uma pausa no horizonte, uma leitura sem ruído.
        </p>
        <p>
          Como ele mesmo escreveu, chega um momento em que as palavras deixam de pertencer apenas a quem as criou e seguem caminho em outras vozes. Que cada texto encontrado aqui faça morada, ainda que por um instante, em quem o lê.
        </p>
        <p className="text-sm text-muted-foreground border-l border-primary pl-4" data-testid="text-edit-status">
          {info.data?.canEdit
            ? 'Você está na conta autorizada do autor. A publicação, edição, exclusão e organização dos textos estão disponíveis para você.'
            : 'A leitura e o compartilhamento são públicos. Adicionar, editar, excluir e reordenar textos exige a conta verificada e autorizada do autor.'}
        </p>
      </div>
      <Link href="/" className="inline-flex mt-8 min-h-11 items-center px-6 rounded-full bg-primary text-primary-foreground text-sm font-semibold" data-testid="link-read">
        Ler os textos
      </Link>
    </div>
  );
}
