import { ToolHowToGuide } from '../toolGuides';

export const GUIDE_ES: Record<string, ToolHowToGuide> = {
  'image-compressor': {
    steps: [
      'Sube tu foto (JPG, PNG o WEBP) desde el área de carga.',
      'Elige el modo por calidad (%) o por tamaño objetivo (KB): 15 KB, 20 KB, 50 KB o un valor personalizado.',
      'Activa "Sharp Photo" y "Edge Crispness" para mantener el texto y los rostros nítidos sin desenfoque.',
      'Pulsa Comprimir, verifica el nuevo tamaño y haz clic en Descargar.',
    ],
    tip: 'Para formularios de 20 KB, usa JPG o WEBP con modo Sharp Photo para máxima claridad.',
  },
  'merge-pdf': {
    steps: [
      'Sube dos o más archivos PDF en el orden en que deseas unirlos.',
      'Usa las flechas para reordenar los archivos y configura el ajuste de tamaño de página.',
      'Escribe un nombre de archivo de salida opcional y elige portada o numeración.',
      'Haz clic en Combinar archivos PDF y descarga el documento unido.',
    ],
    tip: 'Revisa el orden de los archivos antes de combinar para que los capítulos queden exactos.',
  },
  'compress-pdf': {
    steps: [
      'Sube uno o varios archivos PDF (varios archivos se descargan juntos en un ZIP).',
      'Elige el modo de compresión: Smart Auto, Vector sin pérdida, Compresión profunda o Tamaño objetivo (KB/MB).',
      'Ajusta DPI, calidad de imagen, escala de grises o rango de páginas si lo necesitas.',
      'Pulsa Comprimir archivo PDF, revisa el ahorro de tamaño y haz clic en Descargar.',
    ],
    tip: 'Usa Vector sin pérdida para máxima nitidez de texto o Tamaño objetivo para límites estrictos de subida.',
  },
  'pdf-to-word': {
    steps: [
      'Sube el documento PDF que deseas convertir en Word (.docx) editable.',
      'Elige el modo de diseño, fuente y si deseas conservar saltos de página.',
      'Haz clic en Convertir a Word (.doc / .docx) para extraer texto y formato.',
      'Descarga el archivo .docx generado y edítalo libremente en Word o Google Docs.',
    ],
    tip: 'Si tu PDF es una imagen escaneada, ejecuta primero OCR PDF para extraer el texto.',
  },
  'pdf-to-jpg': {
    steps: [
      'Sube tu PDF para convertir las páginas en imágenes JPG de alta resolución.',
      'Elige la resolución DPI, calidad JPG y rango de páginas.',
      'Haz clic en Convertir a imágenes JPG.',
      'Descarga cada página por separado desde la galería o guarda todas juntas en ZIP.',
    ],
    tip: 'Elige 200+ DPI para obtener imágenes listas para imprimir.',
  },
  'pdf-to-png': {
    steps: [
      'Sube tu documento PDF para convertir cada página en imagen PNG sin pérdida.',
      'Ajusta la resolución y el rango de páginas a exportar.',
      'Haz clic en Convertir a imágenes PNG.',
      'Descarga páginas individuales desde la galería o el archivo ZIP completo.',
    ],
    tip: 'PNG mantiene los bordes vectoriales y gráficos más nítidos que JPG.',
  },
  'split-pdf': {
    steps: [
      'Sube tu documento PDF multipágina.',
      'Elige el método de división: Extraer rango, Cada página, Bloques fijos o Múltiples rangos.',
      'Introduce los números de página (por ejemplo: 1-3, 5, 7-9).',
      'Haz clic en Dividir y extraer páginas y descarga tu PDF o ZIP.',
    ],
    tip: 'Usa rangos múltiples como "1-3, 6-10" para separar varios capítulos de una sola vez.',
  },
  'pdf-to-excel': {
    steps: [
      'Sube un PDF con tablas, extractos o filas estructuradas.',
      'Selecciona el delimitador, modo de hoja y rango de páginas.',
      'Haz clic en Extraer a Excel (.xlsx) para organizar columnas y filas.',
      'Descarga el libro .xlsx y ábrelo en Excel o Google Sheets.',
    ],
    tip: 'Puedes combinar todas las tablas en una sola hoja o separarlas por cada página.',
  },
  'jpg-to-pdf': {
    steps: [
      'Sube una o varias imágenes (JPG, PNG, WEBP) en el orden deseado.',
      'Elige el tamaño de papel (A4, Letter, Ajustar a imagen), orientación y márgenes.',
      'Reordena o añade más imágenes si lo necesitas.',
      'Haz clic en Convertir imágenes a PDF y descarga tu documento.',
    ],
    tip: 'Selecciona "Ajustar a imagen" para evitar bordes blancos en documentos escaneados.',
  },
  'rotate-pdf': {
    steps: [
      'Sube el PDF con páginas giradas o al revés.',
      'Elige el ángulo (90°, 180°, 270°), dirección y alcance de páginas.',
      'También puedes girar páginas individuales desde la vista previa.',
      'Pulsa Rotar páginas y descarga el PDF corregido.',
    ],
    tip: 'Usa "Solo horizontal" o rango personalizado para corregir únicamente las páginas inclinadas.',
  },
  'watermark-pdf': {
    steps: [
      'Sube tu documento PDF.',
      'Elige marca de agua de texto o logotipo/sello de imagen.',
      'Personaliza opacidad, rotación, posición, color y páginas.',
      'Haz clic en Aplicar marca de agua y descarga el PDF.',
    ],
    tip: 'Usa el modo Mosaico con 25%–35% de opacidad para proteger toda la página.',
  },
  'page-numbers': {
    steps: [
      'Sube tu archivo PDF.',
      'Elige la posición, estilo de numeración y número inicial.',
      'Configura tamaño de fuente, color, márgenes y si omitir la portada.',
      'Pulsa Añadir números de página y descarga el resultado.',
    ],
    tip: 'Activa "Omitir portada" si la primera página es una carátula.',
  },
  'crop-pdf': {
    steps: [
      'Sube tu documento PDF.',
      'Usa los controles deslizantes para recortar los márgenes superior, inferior, izquierdo y derecho.',
      'Elige si aplicar el recorte a todas las páginas o a un rango.',
      'Pulsa Recortar páginas PDF y descarga el documento recortado.',
    ],
    tip: 'Ideal para eliminar bordes negros de escáner o márgenes blancos excesivos.',
  },
  'resize-pdf': {
    steps: [
      'Sube tu documento PDF.',
      'Selecciona el tamaño de papel objetivo (A4, A3, A5, Letter, Legal) y el ajuste.',
      'Configura la orientación y márgenes.',
      'Pulsa Redimensionar PDF y descarga tu archivo estandarizado.',
    ],
    tip: 'Convierte a A4 antes de imprimir documentos originalmente en formato Carta.',
  },
  'remove-pages': {
    steps: [
      'Sube el archivo PDF con páginas que deseas eliminar.',
      'Haz clic en las miniaturas o escribe los números de página (ej. 2, 4-6).',
      'Verifica cuántas páginas quedarán en el documento.',
      'Haz clic en Eliminar páginas seleccionadas y descarga el PDF limpio.',
    ],
    tip: 'Las miniaturas te ayudan a detectar fácilmente páginas en blanco o duplicadas.',
  },
  'duplicate-pages': {
    steps: [
      'Sube tu documento PDF.',
      'Selecciona las páginas a copiar y el número de copias.',
      'Elige si las copias van justo después o al final del archivo.',
      'Pulsa Duplicar páginas PDF y descarga el resultado.',
    ],
    tip: 'Muy útil para imprimir varias copias de formularios, entradas o certificados.',
  },
  'organize-pdf': {
    steps: [
      'Sube tu PDF para ver las miniaturas de todas las páginas.',
      'Reordena, gira, duplica o elimina páginas fácilmente.',
      'Revisa la secuencia final en la vista previa.',
      'Haz clic en Guardar PDF organizado y descárgalo.',
    ],
    tip: 'Puedes combinar rotación, reordenamiento y borrado en una sola operación.',
  },
  'ocr-pdf': {
    steps: [
      'Sube un archivo PDF escaneado o basado en imágenes.',
      'Elige el idioma del documento y el rango de páginas.',
      'Haz clic en Ejecutar OCR para reconocer el texto.',
      'Copia el texto extraído o descarga el informe resultante.',
    ],
    tip: 'Para documentos bilingües, elige la opción combinada English + Hindi o el idioma correcto.',
  },
  'image-ocr': {
    steps: [
      'Sube una foto o captura de pantalla que contenga texto.',
      'Elige el idioma OCR, filtro de contraste y formato de salida.',
      'Haz clic en Extraer texto de imagen.',
      'Copia el texto reconocido o descárgalo en TXT, Markdown o JSON.',
    ],
    tip: 'Activa el filtro de alto contraste para recibos o fotos con poca luz.',
  },
  'text-to-pdf': {
    steps: [
      'Escribe o pega tu texto o carga un archivo .txt.',
      'Mantén activada la detección automática de encabezados para resaltar títulos en negrita oscura.',
      'Elige colores de fuente, estilo y la opción de PDF editable.',
      'Pulsa Crear PDF desde texto, revisa la vista previa y descarga.',
    ],
    tip: 'Los títulos cortos o numerados se formatean automáticamente en negrita destacada.',
  },
  'html-to-pdf': {
    steps: [
      'Pega tu código HTML o sube un archivo .html/.htm.',
      'Configura orientación, tamaño de fuente y numeración de páginas.',
      'Haz clic en Convertir HTML a PDF.',
      'Revisa la vista previa de la página 1 y descarga el PDF.',
    ],
    tip: 'Usa etiquetas claras como <h1>, <p> y <table> para una maquetación impecable.',
  },
  'word-to-pdf': {
    steps: [
      'Sube tu archivo Word (.docx o .doc).',
      'Ajusta fuente, márgenes, orientación y números de página.',
      'Pulsa Convertir Word a PDF.',
      'Descarga tu documento PDF listo para imprimir o compartir.',
    ],
    tip: 'Los archivos .docx conservan párrafos, encabezados y listas con gran fidelidad.',
  },
  'excel-to-pdf': {
    steps: [
      'Sube tu libro Excel (.xlsx, .xls o .csv).',
      'Elige orientación (horizontal recomendada para tablas anchas) y tamaño de papel.',
      'Haz clic en Convertir Excel a PDF.',
      'Descarga tu informe PDF bien paginado.',
    ],
    tip: 'Usa orientación horizontal si tu hoja tiene más de 5 columnas.',
  },
  'powerpoint-to-pdf': {
    steps: [
      'Sube tu presentación PowerPoint (.pptx o .ppt).',
      'Elige el modo de diseño y tema visual de respaldo.',
      'Haz clic en Convertir a PDF (.pdf).',
      'Descarga tus diapositivas listas para compartir.',
    ],
    tip: 'Ideal para compartir presentaciones cuando el destinatario no tiene PowerPoint.',
  },
  'pdf-to-powerpoint': {
    steps: [
      'Sube el PDF que deseas convertir en diapositivas.',
      'Elige modo híbrido, texto editable o imágenes de diapositiva y selecciona un tema.',
      'Pulsa Convertir a PowerPoint (.pptx).',
      'Descarga el archivo .pptx y ábrelo en PowerPoint o Google Slides.',
    ],
    tip: 'Usa Texto editable si deseas modificar viñetas y títulos en PowerPoint.',
  },
  'pdf-to-pdfa': {
    steps: [
      'Sube el PDF que deseas convertir a formato de archivo a largo plazo.',
      'Selecciona conformidad (PDF/A-1b o PDF/A-2b) y edita título/autor.',
      'Activa el aplanado de formularios si lo necesitas.',
      'Pulsa Convertir a PDF/A de archivo y descarga el PDF.',
    ],
    tip: 'Completa Título y Autor para facilitar búsquedas futuras en archivo.',
  },
  'flatten-pdf': {
    steps: [
      'Sube un PDF con formularios rellenables, firmas o anotaciones.',
      'Elige el modo de aplanado y resolución DPI.',
      'Haz clic en Aplanar capas del PDF.',
      'Descarga tu PDF final bloqueado de solo lectura.',
    ],
    tip: 'Aplanar bloquea firmas y campos rellenos para que nadie pueda alterarlos.',
  },
  'header-footer': {
    steps: [
      'Sube tu archivo PDF.',
      'Escribe el texto de encabezado y pie de página con la alineación deseada.',
      'Ajusta fuente, color, línea divisoria y alcance de páginas.',
      'Pulsa Aplicar encabezado y pie y descarga el PDF.',
    ],
    tip: 'Útil para añadir avisos confidenciales o nombres de empresa en todas las páginas.',
  },
  'pdf-annotation': {
    steps: [
      'Sube el PDF que deseas revisar o anotar.',
      'Elige el tipo de anotación (Nota adhesiva, Sello o Resaltado) y color.',
      'Configura el texto, página y posición.',
      'Pulsa Aplicar anotación PDF y descarga el documento.',
    ],
    tip: 'Usa resaltados semitransparentes para mantener legible el texto inferior.',
  },
  'sign-pdf': {
    steps: [
      'Sube tu documento PDF.',
      'Elige cómo firmar: Dibujar firma, Texto escrito o Sello oficial.',
      'En Sello oficial puedes pulsar el recuadro para estampar tinta o subir una foto de sello real con corrección automática.',
      'Ajusta la posición y páginas, haz clic en Firmar y sellar PDF y descárgalo.',
    ],
    tip: 'Si una foto de sello físico sale invertida en espejo, Auto-Fix la endereza automáticamente.',
  },
  'protect-pdf': {
    steps: [
      'Sube el PDF que deseas proteger con contraseña.',
      'Escribe y confirma la contraseña de apertura.',
      'Configura los permisos de impresión, copia y anotación.',
      'Pulsa Proteger PDF con contraseña y descarga el archivo cifrado.',
    ],
    tip: 'Guarda tu contraseña en un lugar seguro; sin ella no se podrá abrir el documento.',
  },
  'unlock-pdf': {
    steps: [
      'Sube el PDF protegido con contraseña.',
      'Introduce la contraseña actual del archivo.',
      'Pulsa Desbloquear restricciones PDF.',
      'Descarga la copia desbloqueada para abrir e imprimir sin restricciones.',
    ],
    tip: 'Desbloquea solo documentos para los que tengas autorización y contraseña válida.',
  },
  'redact-pdf': {
    steps: [
      'Sube el PDF que contiene texto o áreas sensibles.',
      'Escribe las palabras clave a ocultar o marca cajas manuales de censura.',
      'Haz clic en Ocultar contenido sensible.',
      'Descarga el PDF seguro para compartir.',
    ],
    tip: 'Activa la rasterización permanente para que el texto oculto no pueda copiarse.',
  },
  'compare-pdfs': {
    steps: [
      'Sube exactamente dos archivos PDF (Documento A y Documento B).',
      'Elige las opciones de comparación (mayúsculas, espacios, metadatos).',
      'Haz clic en Comparar ambos documentos.',
      'Revisa el porcentaje de similitud, diferencias y descarga el informe.',
    ],
    tip: 'Excelente para comparar versiones revisadas de contratos o presupuestos.',
  },
  'pdf-info': {
    steps: [
      'Sube cualquier documento PDF para analizar su estructura.',
      'Haz clic en Inspeccionar metadatos PDF.',
      'Revisa número de páginas, dimensiones, fuentes detectadas y cifrado.',
      'Opcionalmente guarda o edita los metadatos.',
    ],
    tip: 'Comprueba rápidamente si un documento es tamaño A4 o Carta antes de imprimir.',
  },
  'search-pdf': {
    steps: [
      'Sube tu documento PDF.',
      'Introduce la palabra, frase o patrón RegEx que deseas buscar.',
      'Pulsa Buscar en el PDF.',
      'Revisa las coincidencias por página y descarga el informe si lo necesitas.',
    ],
    tip: 'Cada resultado muestra un fragmento de contexto para ir directo a la página correcta.',
  },
  'scan-to-pdf': {
    steps: [
      'Usa la cámara del dispositivo o sube fotos escaneadas desde tu galería.',
      'Aplica filtros (Magic Scan, Blanco y Negro o Escala de grises).',
      'Configura el tamaño de papel y la calidad.',
      'Pulsa Crear PDF escaneado y descarga tu documento limpio.',
    ],
    tip: 'El modo Blanco y Negro hace que los recibos y apuntes se lean con total claridad.',
  },
  'qr-code-to-pdf': {
    steps: [
      'Escribe la URL, texto o enlace de pago para codificar en QR.',
      'Personaliza título, subtítulo, diseño en cuadrícula y tamaño de papel.',
      'Pulsa Crear PDF con código QR.',
      'Descarga la hoja PDF lista para imprimir.',
    ],
    tip: 'Imprime múltiples etiquetas QR en una sola hoja para carteles, mesas o productos.',
  },
  'qr-code-maker': {
    steps: [
      'Introduce cualquier URL, enlace WiFi, correo o texto.',
      'Elige tamaño, colores, estilo de módulos y formato (PNG, JPG, WEBP, SVG).',
      'Pulsa Generar código QR para ver la vista previa al instante.',
      'Descarga la imagen QR en alta definición.',
    ],
    tip: 'Usa alto contraste entre código y fondo para que cualquier móvil escanee al instante.',
  },
  'barcode-maker': {
    steps: [
      'Escribe el código SKU o número de producto.',
      'Selecciona el estándar (Code 128, EAN-13, UPC-A, Code 39, ITF) y colores.',
      'Elige el formato de exportación.',
      'Pulsa Generar código de barras y descárgalo.',
    ],
    tip: 'Code 128 admite letras y números; EAN-13 requiere 12–13 dígitos numéricos.',
  },
  'invoice-maker': {
    steps: [
      'Rellena los datos de tu empresa, cliente, número de factura y fechas.',
      'Añade conceptos con cantidad, precio, impuestos y descuentos.',
      'Elige color principal y sello de estado.',
      'Haz clic en Generar factura PDF y descárgala.',
    ],
    tip: 'Los subtotales, impuestos y el saldo total se calculan automáticamente.',
  },
  'resume-builder': {
    steps: [
      'Introduce tu nombre, puesto, contacto, resumen y foto opcional.',
      'Completa experiencia laboral, formación, habilidades e idiomas.',
      'Elige plantilla y color de tema.',
      'Pulsa Crear currículum PDF y descarga tu CV profesional.',
    ],
    tip: 'Usa viñetas breves con verbos de acción y logros medibles.',
  },
  'certificate-maker': {
    steps: [
      'Opcionalmente sube una foto de diseño de certificado para extraer su estilo y colores automáticamente.',
      'Personaliza nombre del destinatario, organización, título, fecha y firmantes.',
      'Ajusta tema, borde, fondo, tipografía y sello viendo la vista previa en vivo.',
      'Pulsa Crear certificado PDF y descarga tu certificado listo para imprimir.',
    ],
    tip: 'Usa "Crear diseño inspirado" para combinar la paleta de tu foto con texto vectorial nítido.',
  },
  'letter-to-pdf': {
    steps: [
      'Elige el estilo de membrete y completa remitente y destinatario.',
      'Redacta asunto, saludo, cuerpo de la carta y firma.',
      'Ajusta tipografía, color y espaciado.',
      'Pulsa Generar carta PDF y descarga el documento.',
    ],
    tip: 'Deja una línea en blanco entre párrafos para un espaciado elegante.',
  },
  'poster-to-pdf': {
    steps: [
      'Introduce el titular del evento, subtítulo, fecha, lugar y descripción.',
      'Elige diseño de fondo, colores y un código QR opcional.',
      'Ajusta orientación y tamaño de página.',
      'Pulsa Crear póster PDF y descarga el cartel.',
    ],
    tip: 'Los titulares breves e impactantes hacen que el cartel destaque mejor.',
  },
  'resize-image': {
    steps: [
      'Sube tu imagen (JPG, PNG o WEBP).',
      'Define ancho y alto exactos en píxeles o usa un botón rápido de porcentaje/red social.',
      'Elige método de ajuste y formato de salida.',
      'Pulsa Redimensionar y descarga la foto.',
    ],
    tip: 'Mantén bloqueada la proporción para no deformar rostros ni logotipos.',
  },
  'convert-image': {
    steps: [
      'Sube tu archivo de imagen.',
      'Selecciona el formato de salida: PNG, JPG o WEBP.',
      'Ajusta calidad, límite de tamaño o color de fondo para JPG.',
      'Haz clic en Convertir y descarga el resultado.',
    ],
    tip: 'Al pasar de PNG transparente a JPG, elige fondo blanco o personalizado.',
  },
  'crop-image': {
    steps: [
      'Sube tu imagen para ver el encuadre en vivo.',
      'Elige relación de aspecto (Libre, 1:1, 16:9, 4:3, 9:16) o recorte manual.',
      'Ajusta posición y tamaño con los deslizadores.',
      'Pulsa Recortar y guardar imagen y descárgala.',
    ],
    tip: 'Usa 1:1 para fotos de perfil y 16:9 para portadas y miniaturas.',
  },
  'sign-image': {
    steps: [
      'Sube la imagen o foto del documento.',
      'Dibuja tu firma, escríbela con tipografía o usa un sello oficial.',
      'Configura posición, tamaño, opacidad y color de tinta.',
      'Pulsa Firmar y guardar imagen y descárgala.',
    ],
    tip: 'Elige salida PNG para conservar bordes nítidos sin compresión.',
  },
  'color-picker': {
    steps: [
      'Sube una imagen o captura de pantalla.',
      'Haz clic sobre cualquier píxel de la imagen para extraer su color exacto.',
      'Copia códigos HEX, RGB, HSL o CMYK con un clic.',
      'Descarga la paleta dominante en PNG, CSS o JSON.',
    ],
    tip: 'Muy práctico para capturar paletas de marca desde logotipos o fotos.',
  },
  'pdf-converter': {
    steps: [
      'Sube tu archivo PDF.',
      'Elige el formato de destino: Word, Excel, CSV, PowerPoint, JPG, PNG, HTML o TXT.',
      'Ajusta rango de páginas y opciones de calidad.',
      'Pulsa Convertir PDF al formato seleccionado y descárgalo.',
    ],
    tip: 'Cambia entre formatos sin tener que volver a subir tu PDF.',
  },
  'edit-pdf': {
    steps: [
      'Sube tu documento PDF.',
      'Añade cuadros de texto, resaltados o etiquetas en cualquier página.',
      'Ajusta posición, tamaño, color y opacidad de cada elemento.',
      'Pulsa Aplicar ediciones y guardar PDF y descárgalo.',
    ],
    tip: 'Revisa la vista previa antes de descargar para comprobar la alineación.',
  },
  'pdf-reader': {
    steps: [
      'Sube cualquier archivo PDF.',
      'Haz clic en Abrir e inspeccionar páginas PDF.',
      'Usa Anterior/Siguiente y los controles de zoom (75%–175%) para leer cómodo.',
      'Copia texto extraído o descarga una copia si lo deseas.',
    ],
    tip: 'Funciona sin conexión dentro del navegador protegiendo tu privacidad.',
  },
  'pdf-form-filler': {
    steps: [
      'Sube un formulario PDF interactivo.',
      'El sistema detecta campos de texto, casillas y listas desplegables.',
      'Rellena cada campo y decide si bloquear/aplanar el formulario.',
      'Pulsa Rellenar y guardar formulario PDF para descargarlo.',
    ],
    tip: 'Activa el bloqueo de campos antes de enviar formularios oficiales.',
  },
  'share-pdf': {
    steps: [
      'Sube el documento PDF que deseas compartir.',
      'Añade título, nota, nivel de compresión y opción de insignia QR.',
      'Pulsa Preparar PDF y QR para compartir.',
      'Usa Compartir ahora o descarga el PDF y el código QR.',
    ],
    tip: 'Usa optimización compacta para enviar archivos rápido por WhatsApp o correo.',
  },
  'request-signatures': {
    steps: [
      'Sube el contrato o acuerdo PDF que requiere firma.',
      'Completa los datos del firmante, fecha límite y estilo de bloque.',
      'Elige la ubicación del bloque de firma y color de acento.',
      'Pulsa Preparar solicitud de firma PDF y descárgalo.',
    ],
    tip: 'Incluye línea de fecha e ID de solicitud para mayor validez formal.',
  },
  'repair-pdf': {
    steps: [
      'Sube un archivo PDF dañado o que no abre correctamente.',
      'Selecciona el modo de reparación.',
      'Haz clic en Reparar y recuperar PDF.',
      'Descarga el archivo reparado y comprueba su apertura.',
    ],
    tip: 'La reconstrucción de páginas recupera contenido legible incluso con cabeceras dañadas.',
  },
  'upscale-image': {
    steps: [
      'Sube una imagen pequeña o de baja resolución.',
      'Elige el factor de ampliación (2x, 3x o 4x) y nitidez de bordes.',
      'Selecciona el formato de salida.',
      'Pulsa Ampliar imagen ahora y descarga la versión HD.',
    ],
    tip: 'Una ampliación 2x con nitidez suave produce retratos y textos muy naturales.',
  },
  'remove-background': {
    steps: [
      'Sube un retrato, producto, firma o logotipo.',
      'Elige el modo de eliminación, tolerancia y suavizado de bordes.',
      'Selecciona fondo transparente (PNG) o un color sólido de reemplazo.',
      'Pulsa Quitar fondo (PNG) y descarga el recorte limpio.',
    ],
    tip: 'Asegúrate de usar formato PNG si necesitas transparencia.',
  },
  'meme-generator': {
    steps: [
      'Sube cualquier imagen o plantilla.',
      'Escribe texto superior, texto inferior y elige estilo de fuente y tamaño.',
      'Revisa la ubicación del texto.',
      'Pulsa Generar imagen meme y descarga tu creación.',
    ],
    tip: 'El texto blanco en mayúsculas con borde negro se lee bien sobre cualquier foto.',
  },
  'photo-editor': {
    steps: [
      'Sube la foto que deseas mejorar.',
      'Ajusta brillo, contraste, saturación, sepia, tono o elige un filtro predefinido.',
      'Observa los cambios al instante en la vista previa.',
      'Pulsa Aplicar filtros y guardar foto y descárgala.',
    ],
    tip: 'Un toque de contraste y saturación da vida a fotos apagadas.',
  },
  'rotate-image': {
    steps: [
      'Sube tu foto (JPG, PNG o WEBP).',
      'Elige rotación (-90°, +90°, 180° o ángulo personalizado) y volteo horizontal/vertical.',
      'Selecciona el formato de exportación.',
      'Pulsa Rotar y voltear imagen y descárgala.',
    ],
    tip: 'Usa el volteo horizontal para corregir selfies invertidas.',
  },
  'html-to-image': {
    steps: [
      'Pega tu fragmento HTML/CSS o sube un archivo .html.',
      'Configura ancho del lienzo, relleno, escala y formato (PNG/JPG/WEBP).',
      'Pulsa Renderizar HTML a imagen.',
      'Revisa el gráfico renderizado y descárgalo.',
    ],
    tip: 'Usa estilos CSS en línea dentro del HTML para colores y tarjetas exactas.',
  },
  'watermark-image': {
    steps: [
      'Sube la foto que quieres proteger o marcar.',
      'Elige marca de texto o logotipo y ajusta opacidad, ángulo y posición.',
      'Selecciona el formato de salida y calidad.',
      'Pulsa Marca de agua en foto y descarga la imagen.',
    ],
    tip: 'Usa patrón en mosaico para muestras y logotipo en esquina para publicaciones.',
  },
  'blur-face': {
    steps: [
      'Sube una foto con rostros, matrículas o datos privados.',
      'Haz clic en la vista previa para colocar áreas de desenfoque o añade varias zonas.',
      'Elige estilo (Desenfoque gaussiano, Mosaico o Barra negra) e intensidad.',
      'Pulsa Aplicar desenfoque de privacidad y descarga la foto protegida.',
    ],
    tip: 'Puedes añadir múltiples zonas independientes para cubrir varios rostros o documentos.',
  },
};

export function createDocGuideEs(label: string, ext: string): ToolHowToGuide {
  return {
    steps: [
      `Sube tu archivo ${label} (${ext}) en el área de carga.`,
      'Ajusta orientación, tamaño de fuente, márgenes y numeración de páginas.',
      'Haz clic en el botón de conversión para generar el PDF en tu navegador.',
      'Revisa la vista previa de la página 1 y pulsa Descargar.',
    ],
    tip: `Para tablas anchas en ${ext}, selecciona orientación Horizontal para aprovechar todo el ancho.`,
  };
}

export function fallbackGuideEs(isFormOrText: boolean): ToolHowToGuide {
  return {
    steps: [
      isFormOrText
        ? 'Introduce tus datos o texto en el panel de entrada superior.'
        : 'Sube tus archivos mediante el área de carga superior.',
      'Ajusta la configuración de la herramienta según tus necesidades.',
      'Haz clic en el botón de acción principal para procesar.',
      'Comprueba la vista previa y pulsa Descargar para guardar el resultado.',
    ],
    tip: 'Todo el procesamiento se realiza de forma privada dentro de tu navegador.',
  };
}
