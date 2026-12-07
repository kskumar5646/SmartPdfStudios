import { ToolHowToGuide } from '../toolGuides';

export const GUIDE_PT: Record<string, ToolHowToGuide> = {
  'image-compressor': {
    steps: [
      'Envie sua foto (JPG, PNG ou WEBP) pela área de upload.',
      'Escolha o modo por Qualidade (%) ou Tamanho Alvo (KB): 15 KB, 20 KB, 50 KB ou valor personalizado.',
      'Mantenha "Sharp Photo" e nitidez de bordas ativos para evitar borrões em rostos e textos.',
      'Clique em Comprimir, confira o tamanho final e clique em Baixar.',
    ],
    tip: 'Para uploads de até 20 KB, JPG ou WEBP com o modo Sharp Photo garantem ótima nitidez.',
  },
  'merge-pdf': {
    steps: [
      'Envie dois ou mais arquivos PDF na ordem em que deseja combiná-los.',
      'Use os botões de seta para reordenar os arquivos e ajuste o tamanho das páginas.',
      'Defina um nome opcional para o arquivo final e marque opções de índice/numeração.',
      'Clique em Juntar arquivos PDF e baixe o documento único.',
    ],
    tip: 'Confira a sequência dos arquivos antes de juntar para manter os capítulos na ordem certa.',
  },
  'compress-pdf': {
    steps: [
      'Envie um ou vários arquivos PDF (múltiplos arquivos são compactados em um ZIP).',
      'Escolha o modo de compressão: Smart Auto, Vetor sem perdas, Redução profunda ou Tamanho Alvo (KB/MB).',
      'Ajuste DPI, qualidade, escala de cinza ou intervalo de páginas se necessário.',
      'Clique em Comprimir arquivo PDF, compare os tamanhos e clique em Baixar.',
    ],
    tip: 'Use Vetor sem perdas para textos nítidos ou Tamanho Alvo para limites rígidos de envio.',
  },
  'pdf-to-word': {
    steps: [
      'Envie o documento PDF que deseja converter em Word (.docx) editável.',
      'Selecione modo de layout, fonte e opções de quebra de página.',
      'Clique em Converter para Word (.doc / .docx).',
      'Baixe o arquivo .docx gerado e edite livremente no Word ou Google Docs.',
    ],
    tip: 'Se o PDF for uma imagem digitalizada, execute primeiro o OCR PDF.',
  },
  'pdf-to-jpg': {
    steps: [
      'Envie seu PDF para transformar as páginas em imagens JPG de alta resolução.',
      'Escolha resolução DPI, qualidade JPG e páginas desejadas.',
      'Clique em Converter para imagens JPG.',
      'Baixe páginas individuais na galeria ou todas juntas em um arquivo ZIP.',
    ],
    tip: 'Escolha 200+ DPI para imagens prontas para impressão.',
  },
  'pdf-to-png': {
    steps: [
      'Envie seu PDF para converter páginas em imagens PNG sem perdas.',
      'Configure resolução e intervalo de páginas.',
      'Clique em Converter para imagens PNG.',
      'Baixe páginas individuais ou o pacote ZIP completo.',
    ],
    tip: 'PNG preserva gráficos e bordas de texto mais nítidos que JPG.',
  },
  'split-pdf': {
    steps: [
      'Envie seu documento PDF multipágina.',
      'Escolha o método: Extrair intervalo, Cada página, Blocos fixos ou Múltiplos intervalos.',
      'Informe os números das páginas (ex.: 1-3, 5, 7-9).',
      'Clique em Dividir e extrair páginas e baixe o PDF ou ZIP.',
    ],
    tip: 'Use múltiplos intervalos como "1-3, 6-10" para separar vários capítulos de uma vez.',
  },
  'pdf-to-excel': {
    steps: [
      'Envie um PDF contendo tabelas, extratos ou colunas estruturadas.',
      'Escolha delimitador, agrupamento de abas e intervalo de páginas.',
      'Clique em Extrair para Excel (.xlsx).',
      'Baixe a planilha .xlsx e abra no Excel ou Google Sheets.',
    ],
    tip: 'Você pode unir tudo em uma única aba ou separar uma aba por página.',
  },
  'jpg-to-pdf': {
    steps: [
      'Envie uma ou mais fotos (JPG, PNG, WEBP) na ordem desejada.',
      'Selecione tamanho do papel (A4, Letter, Ajustar à imagem), orientação e margens.',
      'Reordene ou adicione mais imagens antes de converter.',
      'Clique em Converter imagens para PDF e baixe o documento.',
    ],
    tip: 'Selecione "Ajustar à imagem" para remover bordas brancas em documentos digitalizados.',
  },
  'rotate-pdf': {
    steps: [
      'Envie o PDF com páginas de lado ou de cabeça para baixo.',
      'Selecione ângulo (90°, 180°, 270°), direção e alcance das páginas.',
      'Você também pode girar páginas individuais diretamente na prévia.',
      'Clique em Girar páginas e baixe o PDF corrigido.',
    ],
    tip: 'Use "Somente paisagem" ou intervalo personalizado para ajustar apenas páginas específicas.',
  },
  'watermark-pdf': {
    steps: [
      'Envie seu documento PDF.',
      'Escolha marca d’água de texto ou carimbo/logotipo em imagem.',
      'Personalize opacidade, rotação, posição, cor e páginas.',
      'Clique em Aplicar marca d’água e baixe o PDF.',
    ],
    tip: 'Use o modo Mosaico com 25%–35% de opacidade para proteger toda a página.',
  },
  'page-numbers': {
    steps: [
      'Envie seu arquivo PDF.',
      'Defina posição, estilo de numeração e número inicial.',
      'Ajuste fonte, cor, margens e se deseja pular a capa.',
      'Clique em Adicionar números de página e baixe o PDF.',
    ],
    tip: 'Ative "Pular capa" quando a primeira página for uma página de título.',
  },
  'crop-pdf': {
    steps: [
      'Envie seu documento PDF.',
      'Ajuste os controles de corte Superior, Inferior, Esquerdo e Direito.',
      'Escolha aplicar em todas as páginas ou apenas em páginas selecionadas.',
      'Clique em Cortar páginas do PDF e baixe o arquivo.',
    ],
    tip: 'Ótimo para remover bordas pretas de scanner e margens excessivas.',
  },
  'resize-pdf': {
    steps: [
      'Envie seu documento PDF.',
      'Selecione o formato final (A4, A3, A5, Letter, Legal) e modo de escala.',
      'Ajuste orientação e margens.',
      'Clique em Redimensionar PDF e baixe o documento padronizado.',
    ],
    tip: 'Converta para A4 antes de imprimir documentos originalmente em formato Carta.',
  },
  'remove-pages': {
    steps: [
      'Envie o arquivo PDF.',
      'Clique nas miniaturas das páginas a excluir ou digite os números (ex.: 2, 4-6).',
      'Confira quantas páginas restarão.',
      'Clique em Remover páginas selecionadas e baixe o PDF limpo.',
    ],
    tip: 'As miniaturas facilitam identificar páginas em branco ou duplicadas.',
  },
  'duplicate-pages': {
    steps: [
      'Envie seu documento PDF.',
      'Escolha as páginas e quantas cópias deseja criar.',
      'Defina se as cópias aparecem logo após ou no final do documento.',
      'Clique em Duplicar páginas do PDF e baixe o resultado.',
    ],
    tip: 'Útil quando você precisa de várias cópias de impressão de formulários ou recibos.',
  },
  'organize-pdf': {
    steps: [
      'Envie seu PDF para visualizar todas as miniaturas.',
      'Reordene, gire, duplique ou remova páginas conforme desejar.',
      'Confira a sequência final.',
      'Clique em Salvar PDF organizado e baixe o arquivo.',
    ],
    tip: 'Combine rotação, reordenação e exclusão de páginas em um único passo.',
  },
  'ocr-pdf': {
    steps: [
      'Envie um arquivo PDF digitalizado ou baseado em imagem.',
      'Selecione o idioma do documento e o intervalo de páginas.',
      'Clique em Executar OCR.',
      'Copie o texto extraído ou baixe o relatório.',
    ],
    tip: 'Escolha o idioma exato do documento para maior precisão de reconhecimento.',
  },
  'image-ocr': {
    steps: [
      'Envie uma foto ou captura de tela com texto.',
      'Escolha idioma OCR, filtro de contraste e formato de saída.',
      'Clique em Extrair texto da imagem.',
      'Copie o texto reconhecido ou baixe em TXT, Markdown ou JSON.',
    ],
    tip: 'Ative o aumento de contraste ao ler recibos escuros ou fotos com pouca luz.',
  },
  'text-to-pdf': {
    steps: [
      'Digite ou cole seu texto ou carregue um arquivo .txt.',
      'Mantenha a detecção automática de títulos ativada para destacá-los em negrito escuro.',
      'Escolha cores, estilo de fonte e opção de PDF editável.',
      'Clique em Criar PDF de texto, veja a prévia e baixe.',
    ],
    tip: 'Títulos curtos e linhas numeradas são formatados automaticamente em negrito.',
  },
  'html-to-pdf': {
    steps: [
      'Cole seu código HTML ou envie um arquivo .html/.htm.',
      'Ajuste orientação, tamanho de fonte e numeração.',
      'Clique em Converter HTML para PDF.',
      'Confira a prévia da página 1 e baixe o PDF.',
    ],
    tip: 'Use tags bem estruturadas (<h1>, <p>, <table>) para um layout limpo.',
  },
  'word-to-pdf': {
    steps: [
      'Envie seu arquivo Word (.docx ou .doc).',
      'Ajuste fonte, marges e orientação.',
      'Clique em Converter Word para PDF.',
      'Baixe o PDF pronto para impressão.',
    ],
    tip: 'Arquivos .docx mantêm parágrafos, títulos e listas preservados.',
  },
  'excel-to-pdf': {
    steps: [
      'Envie sua planilha Excel (.xlsx, .xls ou .csv).',
      'Escolha orientação (Paisagem recomendada para tabelas largas) e papel.',
      'Clique em Converter Excel para PDF.',
      'Baixe o relatório PDF formatado.',
    ],
    tip: 'Prefira o modo Paisagem quando sua planilha tiver mais de 5 colunas.',
  },
  'powerpoint-to-pdf': {
    steps: [
      'Envie sua apresentação PowerPoint (.pptx ou .ppt).',
      'Escolha o modo de layout e tema de apoio.',
      'Clique em Converter para PDF (.pdf).',
      'Baixe os slides prontos para compartilhar.',
    ],
    tip: 'Ótimo para enviar slides para quem não possui PowerPoint instalado.',
  },
  'pdf-to-powerpoint': {
    steps: [
      'Envie o documento PDF para converter em slides.',
      'Escolha o modo (Híbrido, Texto editável ou Imagens) e tema visual.',
      'Clique em Converter para PowerPoint (.pptx).',
      'Baixe o arquivo .pptx e abra no PowerPoint ou Google Slides.',
    ],
    tip: 'Use Texto editável se precisar alterar títulos e tópicos depois.',
  },
  'pdf-to-pdfa': {
    steps: [
      'Envie o PDF para arquivamento de longo prazo.',
      'Selecione a norma (PDF/A-1b ou PDF/A-2b) e edite metadados.',
      'Ative o achatamento de formulários se necessário.',
      'Clique em Converter para PDF/A e baixe o arquivo.',
    ],
    tip: 'Preencha Título e Autor para facilitar buscas futuras no arquivo.',
  },
  'flatten-pdf': {
    steps: [
      'Envie um PDF com formulários preenchíveis, assinaturas ou anotações.',
      'Escolha o modo de achatamento e resolução DPI.',
      'Clique em Achatar camadas do PDF.',
      'Baixe o PDF final bloqueado somente leitura.',
    ],
    tip: 'Achatar protege assinaturas e dados preenchidos contra edições.',
  },
  'header-footer': {
    steps: [
      'Envie seu documento PDF.',
      'Informe textos de cabeçalho e rodapé e alinhamento.',
      'Escolha fonte, cor, linha divisória e intervalo de páginas.',
      'Clique em Aplicar cabeçalho e rodapé e baixe.',
    ],
    tip: 'Ideal para inserir avisos de confidencialidade ou nome da empresa em todas as páginas.',
  },
  'pdf-annotation': {
    steps: [
      'Envie o PDF para revisar ou anotar.',
      'Escolha tipo de anotação (Nota adesiva, Carimbo ou Destaque) e cor.',
      'Defina texto, página e posição.',
      'Clique em Aplicar anotação no PDF e baixe.',
    ],
    tip: 'Destaques semitransparentes mantêm o texto abaixo perfeitamente legível.',
  },
  'sign-pdf': {
    steps: [
      'Envie seu documento PDF.',
      'Escolha o método: Desenhar assinatura, Digitar ou Carimbo oficial.',
      'No Carimbo oficial, pressione a caixa para aplicar tinta ou envie foto de carimbo real com correção automática.',
      'Ajuste posição e páginas, clique em Assinar e carimbar PDF e baixe.',
    ],
    tip: 'Se uma foto de carimbo sair espelhada, o Auto-Fix corrige automaticamente.',
  },
  'protect-pdf': {
    steps: [
      'Envie o documento PDF que deseja proteger.',
      'Digite e confirme a senha de abertura.',
      'Configure permissões de impressão, cópia e anotações.',
      'Clique em Proteger PDF com senha e baixe o arquivo criptografado.',
    ],
    tip: 'Guarde sua senha com segurança: sem ela não será possível abrir o PDF.',
  },
  'unlock-pdf': {
    steps: [
      'Envie o arquivo PDF protegido por senha.',
      'Informe a senha atual do PDF.',
      'Clique em Desbloquear restrições do PDF.',
      'Baixe a cópia desbloqueada sem restrições.',
    ],
    tip: 'Desbloqueie apenas arquivos para os quais você possui autorização.',
  },
  'redact-pdf': {
    steps: [
      'Envie o PDF contendo informações confidenciais.',
      'Digite palavras-chave para ocultar ou desenhe áreas manuais.',
      'Clique em Ocultar conteúdo sensível.',
      'Baixe o PDF seguro para compartilhamento.',
    ],
    tip: 'Mantenha a rasterização permanente ativa para impedir cópia do texto oculto.',
  },
  'compare-pdfs': {
    steps: [
      'Envie exatamente dois arquivos PDF (Documento A e Documento B).',
      'Ajuste as opções de comparação.',
      'Clique em Comparar ambos os documentos.',
      'Analise a porcentagem de correspondência, diferenças e baixe o relatório.',
    ],
    tip: 'Excelente para revisar contratos atualizados lado a lado.',
  },
  'pdf-info': {
    steps: [
      'Envie qualquer documento PDF.',
      'Clique em Inspecionar metadados PDF.',
      'Veja dimensões, criptografia, fontes detectadas e contagem de palavras.',
      'Opcionalmente salve ou edite metadados.',
    ],
    tip: 'Confira rapidamente se um arquivo é A4 ou Carta antes da impressão.',
  },
  'search-pdf': {
    steps: [
      'Envie seu documento PDF.',
      'Digite a palavra, frase ou padrão RegEx para localizar.',
      'Clique em Pesquisar no PDF.',
      'Veja as páginas correspondentes e baixe o relatório se desejar.',
    ],
    tip: 'Os resultados mostram trechos de contexto para ir direto ao ponto exato.',
  },
  'scan-to-pdf': {
    steps: [
      'Use a câmera do dispositivo ou envie fotos digitalizadas da galeria.',
      'Aplique filtros (Magic Scan, P&B ou Escala de cinza).',
      'Escolha tamanho de papel e qualidade.',
      'Clique em Criar PDF digitalizado e baixe seu documento.',
    ],
    tip: 'O modo Preto e Branco deixa recibos e anotações muito mais legíveis.',
  },
  'qr-code-to-pdf': {
    steps: [
      'Digite o link, texto ou dados para codificar em QR.',
      'Personalize título, grade na página e tamanho do papel.',
      'Clique em Criar PDF de código QR.',
      'Baixe a folha pronta para imprimir.',
    ],
    tip: 'Imprima várias etiquetas QR em uma única página A4.',
  },
  'qr-code-maker': {
    steps: [
      'Insira qualquer URL, rede WiFi, e-mail ou texto.',
      'Personalize cores, tamanho, estilo e formato (PNG/JPG/WEBP/SVG).',
      'Clique em Gerar código QR.',
      'Baixe a imagem QR nítida.',
    ],
    tip: 'Use alto contraste entre fundo claro e código escuro para leitura imediata.',
  },
  'barcode-maker': {
    steps: [
      'Informe o código SKU ou numeração do produto.',
      'Escolha o padrão (Code 128, EAN-13, UPC-A, Code 39, ITF) e cores.',
      'Defina o formato de saída.',
      'Clique em Gerar código de barras e baixe.',
    ],
    tip: 'Code 128 aceita letras e números; EAN-13 exige 12–13 dígitos.',
  },
  'invoice-maker': {
    steps: [
      'Preencha os dados da sua empresa, do cliente, número e datas.',
      'Adicione itens com quantidade, valor, impostos e desconto.',
      'Escolha a cor do cabeçalho e selo de status.',
      'Clique em Gerar fatura PDF e baixe.',
    ],
    tip: 'Subtotais, impostos e saldo final são calculados automaticamente.',
  },
  'resume-builder': {
    steps: [
      'Preencha nome, cargo, contato, resumo profissional e foto opcional.',
      'Adicione experiência, formação, habilidades e idiomas.',
      'Escolha o modelo de layout e cor do tema.',
      'Clique em Gerar currículo PDF e baixe seu CV.',
    ],
    tip: 'Use tópicos curtos destacando conquistas mensuráveis.',
  },
  'certificate-maker': {
    steps: [
      'Envie opcionalmente uma imagem de referência para extrair paleta e estilo automaticamente.',
      'Personalize destinatário, instituição, título, data e assinaturas.',
      'Escolha tema, borda, fundo, fonte e selo observando a prévia ao vivo.',
      'Clique em Criar certificado PDF e baixe pronto para impressão.',
    ],
    tip: 'Use "Criar design inspirado" para combinar as cores da foto com tipografia nítida.',
  },
  'letter-to-pdf': {
    steps: [
      'Escolha o estilo de papel timbrado e preencha remetente e destinatário.',
      'Escreva assunto, saudação, corpo da carta e despedida.',
      'Ajuste fonte e cor de destaque.',
      'Clique em Gerar carta PDF e baixe o documento.',
    ],
    tip: 'Deixe uma linha em branco entre parágrafos para espaçamento automático limpo.',
  },
  'poster-to-pdf': {
    steps: [
      'Informe título, subtítulo, data, local e descrição do evento.',
      'Selecione plano de fundo, cores e QR Code opcional de inscrição.',
      'Ajuste orientação e tamanho.',
      'Clique em Criar pôster PDF e baixe o material.',
    ],
    tip: 'Títulos curtos e diretos chamam mais atenção em cartazes impressos e digitais.',
  },
  'resize-image': {
    steps: [
      'Envie sua imagem (JPG, PNG ou WEBP).',
      'Defina largura × altura em pixels ou use um botão rápido de escala/rede social.',
      'Escolha método de ajuste e formato final.',
      'Clique em Redimensionar e baixe a imagem.',
    ],
    tip: 'Mantenha a proporção travada para não distorcer rostos ou logotipos.',
  },
  'convert-image': {
    steps: [
      'Envie seu arquivo de imagem.',
      'Selecione o formato desejado: PNG, JPG ou WEBP.',
      'Ajuste qualidade, limite máximo ou cor de fundo para JPG.',
      'Clique em Converter e baixe o arquivo.',
    ],
    tip: 'Ao converter PNG transparente para JPG, selecione fundo branco ou personalizado.',
  },
  'crop-image': {
    steps: [
      'Envie sua imagem para ver a prévia interativa de corte.',
      'Escolha a proporção (Livre, 1:1, 16:9, 4:3, 9:16) ou corte as margens.',
      'Ajuste posição e dimensões nos controles.',
      'Clique em Cortar e salvar imagem e baixe.',
    ],
    tip: 'Use 1:1 para fotos de perfil e 16:9 para banners e miniaturas.',
  },
  'sign-image': {
    steps: [
      'Envie a foto, documento ou certificado em imagem.',
      'Desenhe sua assinatura, digite ou use um carimbo oficial.',
      'Configure posição, tamanho, opacidade e cor da tinta.',
      'Clique em Assinar e salvar imagem e baixe.',
    ],
    tip: 'O formato PNG mantém contornos nítidos de tinta sem perda.',
  },
  'color-picker': {
    steps: [
      'Envie uma imagem ou captura de tela.',
      'Clique em qualquer pixel da imagem para extrair sua cor exata.',
      'Copie códigos HEX, RGB, HSL ou CMYK com um clique.',
      'Exporte a paleta dominante como PNG, CSS ou JSON.',
    ],
    tip: 'Perfeito para capturar cores oficiais direto de logotipos e artes.',
  },
  'pdf-converter': {
    steps: [
      'Envie seu arquivo PDF.',
      'Escolha o formato desejado: Word, Excel, CSV, PowerPoint, JPG, PNG, HTML ou TXT.',
      'Configure páginas e opções de qualidade.',
      'Clique em Converter PDF para o formato selecionado e baixe.',
    ],
    tip: 'Alterne entre vários formatos de saída sem reenviar o PDF.',
  },
  'edit-pdf': {
    steps: [
      'Envie seu documento PDF.',
      'Adicione textos, destaques ou anotações em qualquer página.',
      'Ajuste coordenadas, tamanho, cor e opacidade.',
      'Clique em Aplicar edições e salvar PDF e baixe.',
    ],
    tip: 'Veja a prévia da página antes de baixar para confirmar o alinhamento.',
  },
  'pdf-reader': {
    steps: [
      'Envie qualquer documento PDF.',
      'Clique em Abrir e inspecionar páginas PDF.',
      'Navegue com Ant./Próx. e ajuste o zoom (75%–175%).',
      'Copie texto extraído ou baixe uma cópia se desejar.',
    ],
    tip: 'Funciona totalmente offline no navegador protegendo sua privacidade.',
  },
  'pdf-form-filler': {
    steps: [
      'Envie um formulário PDF preenchível.',
      'Campos de texto, caixas e listas são detectados automaticamente.',
      'Preencha tudo e escolha se deseja travar os campos.',
      'Clique em Preencher e salvar formulário PDF.',
    ],
    tip: 'Trave os campos antes de enviar formulários oficiais.',
  },
  'share-pdf': {
    steps: [
      'Envie o documento PDF que deseja compartilhar.',
      'Informe título, nota, nível de otimização e opções de QR.',
      'Clique em Preparar PDF e QR para compartilhar.',
      'Clique em Compartilhar agora ou baixe o PDF e o selo QR.',
    ],
    tip: 'Use a otimização compacta para enviar rápido pelo WhatsApp ou e-mail.',
  },
  'request-signatures': {
    steps: [
      'Envie o contrato ou documento PDF.',
      'Preencha destinatário, prazo e estilo do bloco de assinatura.',
      'Escolha posição e cor de destaque.',
      'Clique em Preparar solicitação de assinatura PDF e baixe.',
    ],
    tip: 'Inclua linha de data e ID da solicitação para maior formalidade.',
  },
  'repair-pdf': {
    steps: [
      'Envie um arquivo PDF corrompido ou com erro de abertura.',
      'Selecione o modo de reparo.',
      'Clique em Reparar e recuperar PDF.',
      'Baixe o PDF recuperado e verifique a leitura.',
    ],
    tip: 'A recuperação profunda ajuda a salvar páginas mesmo com cabeçalhos danificados.',
  },
  'upscale-image': {
    steps: [
      'Envie uma imagem pequena ou de baixa resolução.',
      'Escolha o fator (2x, 3x ou 4x) e nitidez de bordas.',
      'Selecione o formato de saída.',
      'Clique em Ampliar imagem agora e baixe em HD.',
    ],
    tip: 'Ampliação 2x com nitidez moderada oferece resultados mais naturais.',
  },
  'remove-background': {
    steps: [
      'Envie um retrato, produto, logotipo ou assinatura.',
      'Ajuste modo, tolerância e suavização de bordas.',
      'Escolha fundo transparente (PNG) ou cor sólida.',
      'Clique em Remover fundo (PNG) e baixe o recorte.',
    ],
    tip: 'Para fundo transparente, mantenha o formato de saída em PNG.',
  },
  'meme-generator': {
    steps: [
      'Envie qualquer imagem ou modelo.',
      'Digite os textos superior e inferior e personalize a fonte.',
      'Verifique a posição dos textos.',
      'Clique em Gerar imagem de meme e baixe.',
    ],
    tip: 'Texto branco em negrito com contorno preto fica legível sobre qualquer foto.',
  },
  'photo-editor': {
    steps: [
      'Envie a foto que deseja editar.',
      'Ajuste brilho, contraste, saturação, sépia, matiz ou filtros prontos.',
      'Confira os ajustes em tempo real na prévia.',
      'Clique em Aplicar filtros e salvar foto e baixe.',
    ],
    tip: 'Um leve aumento de contraste e saturação dá vida a fotos opacas.',
  },
  'rotate-image': {
    steps: [
      'Envie sua foto (JPG, PNG ou WEBP).',
      'Escolha o ângulo (-90°, +90°, 180° ou livre) e inversões.',
      'Defina o formato de saída.',
      'Clique em Girar e inverter imagem e baixe.',
    ],
    tip: 'Use a inversão horizontal para corrigir selfies espelhadas.',
  },
  'html-to-image': {
    steps: [
      'Cole seu trecho HTML/CSS ou envie um arquivo .html.',
      'Configure largura, espaçamento, escala e formato (PNG/JPG/WEBP).',
      'Clique em Renderizar HTML para imagem.',
      'Veja o resultado e baixe a imagem.',
    ],
    tip: 'Use CSS inline no HTML para garantir cores e cartões exatos.',
  },
  'watermark-image': {
    steps: [
      'Envie a foto que deseja proteger ou assinar.',
      'Escolha texto ou logotipo e ajuste opacidade, ângulo e posição.',
      'Escolha o formato e qualidade.',
      'Clique em Marca d’água na foto e baixe.',
    ],
    tip: 'Use padrão em mosaico para proteger amostras e logo no canto para redes sociais.',
  },
  'blur-face': {
    steps: [
      'Envie uma foto com rostos, placas ou dados privados.',
      'Clique na imagem para posicionar áreas de desfoque ou adicione múltiplas regiões.',
      'Escolha o estilo (Desfoque gaussiano, Mosaico ou Tarja preta) e intensidade.',
      'Clique em Aplicar desfoque de privacidade e baixe.',
    ],
    tip: 'Adicione quantas regiões independentes precisar na mesma foto.',
  },
};

export function createDocGuidePt(label: string, ext: string): ToolHowToGuide {
  return {
    steps: [
      `Envie seu arquivo ${label} (${ext}) na área de upload.`,
      'Ajuste orientação, tamanho da fonte, margens e numeração.',
      'Clique no botão de conversão para processar diretamente no navegador.',
      'Confira a prévia da página 1 e clique em Baixar.',
    ],
    tip: `Para tabelas largas em ${ext}, selecione orientação Paisagem.`,
  };
}

export function fallbackGuidePt(isFormOrText: boolean): ToolHowToGuide {
  return {
    steps: [
      isFormOrText
        ? 'Insira seus dados ou texto no painel de entrada acima.'
        : 'Envie seus arquivos usando a área de upload acima.',
      'Ajuste as configurações e opções de saída conforme necessário.',
      'Clique no botão de ação principal para processar.',
      'Confira a prévia e clique em Baixar para salvar o resultado.',
    ],
    tip: 'Todo o processamento ocorre localmente no navegador com total privacidade.',
  };
}
