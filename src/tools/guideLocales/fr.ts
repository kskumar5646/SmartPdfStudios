import { ToolHowToGuide } from '../toolGuides';

export const GUIDE_FR: Record<string, ToolHowToGuide> = {
  'image-compressor': {
    steps: [
      'Importez votre image (JPG, PNG ou WEBP) depuis la zone de dépôt.',
      'Choisissez le mode Qualité (%) ou Taille cible (KB) : 15 KB, 20 KB, 50 KB ou valeur personnalisée.',
      'Activez « Sharp Photo » et la netteté des contours pour éviter tout flou sur les visages et textes.',
      'Cliquez sur Compresser, vérifiez la taille obtenue puis cliquez sur Télécharger.',
    ],
    tip: 'Pour une limite de 20 KB, JPG ou WEBP avec le mode Sharp Photo offre la meilleure netteté.',
  },
  'merge-pdf': {
    steps: [
      'Importez deux fichiers PDF ou plus dans l’ordre souhaité.',
      'Réorganisez les fichiers avec les flèches et ajustez les options de page.',
      'Saisissez un nom de sortie facultatif et choisissez sommaire ou pagination.',
      'Cliquez sur Fusionner les fichiers PDF puis téléchargez le document unique.',
    ],
    tip: 'Vérifiez l’ordre des documents avant la fusion afin que les chapitres se suivent.',
  },
  'compress-pdf': {
    steps: [
      'Importez un ou plusieurs fichiers PDF (plusieurs fichiers sont regroupés en ZIP).',
      'Choisissez le mode : Smart Auto, Vector sans perte, Compression forte ou Taille cible (KB/MB).',
      'Ajustez le DPI, la qualité image, les niveaux de gris ou la plage de pages.',
      'Cliquez sur Compresser le fichier PDF, vérifiez la réduction puis téléchargez.',
    ],
    tip: 'Utilisez Vector sans perte pour un texte ultra net ou Taille cible pour respecter un quota.',
  },
  'pdf-to-word': {
    steps: [
      'Importez le document PDF à convertir en fichier Word (.docx) modifiable.',
      'Choisissez le mode de mise en page, la police et les sauts de page.',
      'Cliquez sur Convertir en Word (.doc / .docx).',
      'Téléchargez le fichier .docx généré et modifiez-le librement.',
    ],
    tip: 'Si le PDF provient d’un scan image, exécutez d’abord OCR PDF.',
  },
  'pdf-to-jpg': {
    steps: [
      'Importez votre PDF pour exporter les pages en images JPG haute résolution.',
      'Sélectionnez la résolution DPI, la qualité JPG et les pages voulues.',
      'Cliquez sur Convertir en images JPG.',
      'Téléchargez chaque page individuellement ou l’ensemble dans une archive ZIP.',
    ],
    tip: 'Choisissez 200+ DPI pour des images prêtes à imprimer.',
  },
  'pdf-to-png': {
    steps: [
      'Importez votre PDF pour convertir ses pages en images PNG sans perte.',
      'Réglez la résolution et la plage de pages.',
      'Cliquez sur Convertir en images PNG.',
      'Téléchargez les images une par une ou en archive ZIP.',
    ],
    tip: 'Le format PNG garde les graphiques et bords de texte plus nets que le JPG.',
  },
  'split-pdf': {
    steps: [
      'Importez votre document PDF multipage.',
      'Choisissez la méthode : Extraire une plage, Chaque page, Blocs fixes ou Plages multiples.',
      'Saisissez les numéros de pages (ex. 1-3, 5, 7-9).',
      'Cliquez sur Diviser et extraire les pages puis téléchargez le PDF ou le ZIP.',
    ],
    tip: 'Utilisez les plages multiples comme « 1-3, 6-10 » pour séparer plusieurs chapitres.',
  },
  'pdf-to-excel': {
    steps: [
      'Importez un PDF contenant des tableaux ou des données structurées.',
      'Sélectionnez le séparateur, le regroupement des feuilles et les pages.',
      'Cliquez sur Extraire vers Excel (.xlsx).',
      'Téléchargez le classeur .xlsx et ouvrez-le dans Excel ou Sheets.',
    ],
    tip: 'Vous pouvez regrouper toutes les pages dans une seule feuille ou créer une feuille par page.',
  },
  'jpg-to-pdf': {
    steps: [
      'Importez une ou plusieurs photos (JPG, PNG, WEBP) dans l’ordre voulu.',
      'Choisissez le format de papier (A4, Letter, Adapter à l’image), l’orientation et les marges.',
      'Réorganisez ou ajoutez d’autres images si besoin.',
      'Cliquez sur Convertir les images en PDF et téléchargez votre fichier.',
    ],
    tip: 'Choisissez « Adapter à l’image » pour supprimer les bordures blanches.',
  },
  'rotate-pdf': {
    steps: [
      'Importez le PDF contenant des pages mal orientées.',
      'Choisissez l’angle (90°, 180°, 270°), le sens et la sélection de pages.',
      'Vous pouvez aussi ajuster chaque page individuellement.',
      'Cliquez sur Pivoter les pages puis téléchargez le PDF corrigé.',
    ],
    tip: 'Utilisez « Paysage uniquement » ou une plage personnalisée pour ne pivoter que les pages de travers.',
  },
  'watermark-pdf': {
    steps: [
      'Importez votre document PDF.',
      'Choisissez un filigrane texte ou un logo/tampon image.',
      'Réglez l’opacité, la rotation, la position, la couleur et les pages cibles.',
      'Cliquez sur Appliquer le filigrane puis téléchargez.',
    ],
    tip: 'Le mode Mosaïque à 25%–35% d’opacité protège efficacement toute la page.',
  },
  'page-numbers': {
    steps: [
      'Importez votre fichier PDF.',
      'Sélectionnez la position, le format et le numéro de départ.',
      'Ajustez la taille, la couleur, les marges et l’option pour ignorer la couverture.',
      'Cliquez sur Ajouter les numéros de page puis téléchargez.',
    ],
    tip: 'Cochez « Ignorer la page de couverture » si la première page est un titre.',
  },
  'crop-pdf': {
    steps: [
      'Importez votre document PDF.',
      'Ajustez les curseurs de rognage Haut, Bas, Gauche et Droite.',
      'Choisissez si le rognage s’applique à toutes les pages ou à une plage.',
      'Cliquez sur Rogner les pages PDF puis téléchargez.',
    ],
    tip: 'Très utile pour retirer les bordures noires de scanner.',
  },
  'resize-pdf': {
    steps: [
      'Importez votre document PDF.',
      'Choisissez le format cible (A4, A3, A5, Letter, Legal) et le mode d’ajustement.',
      'Configurez l’orientation et les marges.',
      'Cliquez sur Redimensionner le PDF puis téléchargez.',
    ],
    tip: 'Convertissez vos fichiers Letter au format A4 avant impression.',
  },
  'remove-pages': {
    steps: [
      'Importez votre document PDF.',
      'Cliquez sur les vignettes des pages à retirer ou saisissez leurs numéros (ex. 2, 4-6).',
      'Vérifiez le nombre de pages restantes.',
      'Cliquez sur Supprimer les pages choisies puis téléchargez.',
    ],
    tip: 'Les vignettes facilitent le repérage des pages blanches ou en double.',
  },
  'duplicate-pages': {
    steps: [
      'Importez votre document PDF.',
      'Indiquez les pages à copier et le nombre d’exemplaires.',
      'Choisissez de placer les copies juste après ou à la fin du document.',
      'Cliquez sur Dupliquer les pages PDF puis téléchargez.',
    ],
    tip: 'Pratique pour imprimer plusieurs exemplaires d’un formulaire ou billet.',
  },
  'organize-pdf': {
    steps: [
      'Importez votre PDF pour afficher toutes les vignettes.',
      'Réorganisez, pivotez, dupliquez ou supprimez des pages librement.',
      'Vérifiez l’ordre final.',
      'Cliquez sur Enregistrer le PDF réorganisé puis téléchargez.',
    ],
    tip: 'Combinez rotation, réorganisation et suppression en un seul traitement.',
  },
  'ocr-pdf': {
    steps: [
      'Importez un PDF scanné ou composé d’images.',
      'Sélectionnez la langue du texte et la plage de pages.',
      'Cliquez sur Lancer la reconnaissance OCR.',
      'Copiez le texte extrait ou téléchargez le rapport.',
    ],
    tip: 'Choisissez la langue exacte du document pour maximiser la précision OCR.',
  },
  'image-ocr': {
    steps: [
      'Importez une photo ou capture d’écran contenant du texte.',
      'Choisissez la langue OCR, le filtre de contraste et le format de sortie.',
      'Cliquez sur Extraire le texte de l’image.',
      'Copiez le texte ou téléchargez-le en TXT, Markdown ou JSON.',
    ],
    tip: 'Activez le renforcement de contraste sur les reçus sombres.',
  },
  'text-to-pdf': {
    steps: [
      'Saisissez ou collez votre texte, ou importez un fichier .txt.',
      'Laissez activée la détection automatique des titres pour les mettre en gras foncé.',
      'Choisissez la couleur du texte, des titres, la police et l’option PDF modifiable.',
      'Cliquez sur Créer un PDF depuis du texte puis téléchargez.',
    ],
    tip: 'Les titres courts et numérotés sont automatiquement mis en valeur en gras.',
  },
  'html-to-pdf': {
    steps: [
      'Collez votre code HTML ou importez un fichier .html/.htm.',
      'Réglez l’orientation, la taille de police et la pagination.',
      'Cliquez sur Convertir HTML en PDF.',
      'Vérifiez l’aperçu de la page 1 et téléchargez le PDF.',
    ],
    tip: 'Utilisez des balises structurées (<h1>, <p>, <table>) pour un rendu optimal.',
  },
  'word-to-pdf': {
    steps: [
      'Importez votre fichier Word (.docx ou .doc).',
      'Ajustez taille de police, marges et orientation.',
      'Cliquez sur Convertir Word en PDF.',
      'Téléchargez votre PDF prêt à imprimer.',
    ],
    tip: 'Les fichiers .docx conservent fidèlement paragraphes, titres et listes.',
  },
  'excel-to-pdf': {
    steps: [
      'Importez votre classeur Excel (.xlsx, .xls ou .csv).',
      'Choisissez l’orientation (Paysage conseillé pour les grands tableaux) et le format.',
      'Cliquez sur Convertir Excel en PDF.',
      'Téléchargez le rapport PDF mis en page.',
    ],
    tip: 'Passez en mode Paysage lorsque votre tableau dépasse 5 colonnes.',
  },
  'powerpoint-to-pdf': {
    steps: [
      'Importez votre présentation PowerPoint (.pptx ou .ppt).',
      'Choisissez le mode de mise en page et le thème de secours.',
      'Cliquez sur Convertir en PDF (.pdf).',
      'Téléchargez vos diapositives prêtes au partage.',
    ],
    tip: 'Idéal pour partager un diaporama sans que vos destinataires aient PowerPoint.',
  },
  'pdf-to-powerpoint': {
    steps: [
      'Importez le document PDF à transformer en diapositives.',
      'Choisissez le mode (Hybride, Texte modifiable ou Images) et le thème.',
      'Cliquez sur Convertir en PowerPoint (.pptx).',
      'Téléchargez le fichier .pptx et ouvrez-le dans PowerPoint.',
    ],
    tip: 'Choisissez Texte modifiable pour éditer les puces et titres.',
  },
  'pdf-to-pdfa': {
    steps: [
      'Importez le PDF à archiver durablement.',
      'Sélectionnez la norme (PDF/A-1b ou PDF/A-2b) et renseignez les métadonnées.',
      'Aplatissez les formulaires si nécessaire.',
      'Cliquez sur Convertir en PDF/A d’archive et téléchargez.',
    ],
    tip: 'Renseignez Titre et Auteur pour faciliter l’indexation en archive.',
  },
  'flatten-pdf': {
    steps: [
      'Importez un PDF contenant formulaires, signatures ou annotations.',
      'Choisissez le mode d’aplatissement et la résolution DPI.',
      'Cliquez sur Aplatir les calques PDF.',
      'Téléchargez votre PDF final figé en lecture seule.',
    ],
    tip: 'L’aplatissement verrouille définitivement les signatures et champs remplis.',
  },
  'header-footer': {
    steps: [
      'Importez votre fichier PDF.',
      'Saisissez les textes d’en-tête et de pied de page avec leur alignement.',
      'Réglez police, couleur, ligne de séparation et pages cibles.',
      'Cliquez sur Appliquer en-tête et pied puis téléchargez.',
    ],
    tip: 'Parfait pour ajouter mentions confidentielles ou nom d’entreprise sur chaque page.',
  },
  'pdf-annotation': {
    steps: [
      'Importez le PDF à annoter ou commenter.',
      'Choisissez le type (Note, Tampon ou Surlignage) et la couleur.',
      'Définissez texte, page cible et emplacement.',
      'Cliquez sur Appliquer l’annotation PDF puis téléchargez.',
    ],
    tip: 'Gardez une opacité modérée sur les surlignages pour laisser le texte lisible.',
  },
  'sign-pdf': {
    steps: [
      'Importez votre document PDF.',
      'Choisissez votre méthode : Dessiner, Texte dactylographié ou Tampon officiel.',
      'Dans Tampon officiel, cliquez dans le cadre pour imprimer l’encre ou importez un vrai tampon photo avec redressement automatique.',
      'Choisissez emplacement et pages, cliquez sur Signer et cacheter PDF puis téléchargez.',
    ],
    tip: 'Auto-Fix redresse automatiquement les photos de tampons inversées en miroir.',
  },
  'protect-pdf': {
    steps: [
      'Importez le document PDF à chiffrer.',
      'Saisissez et confirmez un mot de passe d’ouverture.',
      'Configurez les autorisations d’impression, copie et annotation.',
      'Cliquez sur Protéger le PDF par mot de passe et téléchargez.',
    ],
    tip: 'Conservez précieusement votre mot de passe : aucun déverrouillage n’est possible sans lui.',
  },
  'unlock-pdf': {
    steps: [
      'Importez le PDF protégé par mot de passe.',
      'Saisissez le mot de passe actuel du document.',
      'Cliquez sur Supprimer les restrictions PDF.',
      'Téléchargez la copie déverrouillée.',
    ],
    tip: 'Ne déverrouillez que les documents dont vous détenez l’accès légitime.',
  },
  'redact-pdf': {
    steps: [
      'Importez le PDF contenant des données sensibles.',
      'Indiquez les mots-clés à masquer ou ajoutez des zones manuelles.',
      'Cliquez sur Biffer le contenu sensible.',
      'Téléchargez le PDF nettoyé prêt à être partagé.',
    ],
    tip: 'Laissez la rastérisation permanente active afin qu’aucun texte caché ne puisse être copié.',
  },
  'compare-pdfs': {
    steps: [
      'Importez exactement deux fichiers PDF (Document A et Document B).',
      'Réglez les options de comparaison.',
      'Cliquez sur Comparer les deux documents.',
      'Consultez le pourcentage de similarité, les écarts et téléchargez le rapport.',
    ],
    tip: 'Idéal pour vérifier deux versions successives d’un contrat.',
  },
  'pdf-info': {
    steps: [
      'Importez n’importe quel document PDF.',
      'Cliquez sur Inspecter les métadonnées PDF.',
      'Consultez dimensions, chiffrement, polices détectées et statistiques.',
      'Enregistrez ou vérifiez les métadonnées si besoin.',
    ],
    tip: 'Vérifiez rapidement si un document est en A4 ou US Letter avant d’imprimer.',
  },
  'search-pdf': {
    steps: [
      'Importez votre document PDF.',
      'Entrez le mot, l’expression ou le motif RegEx à rechercher.',
      'Cliquez sur Rechercher dans le PDF.',
      'Consultez la liste des pages correspondantes et leurs extraits.',
    ],
    tip: 'Chaque résultat inclut son contexte pour retrouver directement le bon passage.',
  },
  'scan-to-pdf': {
    steps: [
      'Utilisez votre caméra ou importez des photos depuis votre galerie.',
      'Appliquez les filtres (Magic Scan, Noir & Blanc ou Niveaux de gris).',
      'Sélectionnez format papier et qualité.',
      'Cliquez sur Créer un PDF numérisé puis téléchargez.',
    ],
    tip: 'Le filtre Noir & Blanc rend les tickets et notes manuscrites bien plus nets.',
  },
  'qr-code-to-pdf': {
    steps: [
      'Saisissez l’URL, le texte ou les coordonnées à encoder.',
      'Personnalisez titre, grille (1x, 2×2, 2×3) et format papier.',
      'Cliquez sur Créer un PDF code QR.',
      'Téléchargez la planche prête à imprimer.',
    ],
    tip: 'Imprimez plusieurs codes QR identiques sur une seule feuille A4.',
  },
  'qr-code-maker': {
    steps: [
      'Saisissez une URL, un accès WiFi, un e-mail ou du texte.',
      'Choisissez taille, couleurs, forme et format d’image (PNG/JPG/WEBP/SVG).',
      'Cliquez sur Générer le code QR.',
      'Téléchargez votre QR code haute netteté.',
    ],
    tip: 'Privilégiez un code foncé sur fond clair pour une lecture instantanée.',
  },
  'barcode-maker': {
    steps: [
      'Saisissez votre référence SKU ou numéro de produit.',
      'Choisissez la norme (Code 128, EAN-13, UPC-A, Code 39, ITF) et les couleurs.',
      'Sélectionnez le format de sortie.',
      'Cliquez sur Générer le code-barres et téléchargez.',
    ],
    tip: 'Code 128 gère lettres et chiffres ; EAN-13 attend 12 à 13 chiffres.',
  },
  'invoice-maker': {
    steps: [
      'Renseignez votre entreprise, le client, le numéro de facture et les dates.',
      'Ajoutez vos lignes avec quantité, tarif, TVA et remise.',
      'Choisissez la couleur et le statut de paiement.',
      'Cliquez sur Générer la facture PDF et téléchargez.',
    ],
    tip: 'Les sous-totaux, taxes et le solde dû sont calculés automatiquement.',
  },
  'resume-builder': {
    steps: [
      'Complétez votre identité, titre de poste, coordonnées, résumé et photo facultative.',
      'Ajoutez expériences, formations, compétences et langues.',
      'Sélectionnez un modèle et une couleur.',
      'Cliquez sur Créer le CV PDF et téléchargez.',
    ],
    tip: 'Privilégiez des puces courtes mettant en avant vos résultats concrets.',
  },
  'certificate-maker': {
    steps: [
      'Importez éventuellement une image de référence pour adapter automatiquement palette et style.',
      'Modifiez nom du lauréat, organisation, intitulé, date et signataires.',
      'Ajustez thème, bordure, fond, police et sceau en observant l’aperçu en direct.',
      'Cliquez sur Créer le certificat PDF et téléchargez.',
    ],
    tip: 'Utilisez « Créer un design inspiré » pour allier couleurs de photo et texte vectoriel net.',
  },
  'letter-to-pdf': {
    steps: [
      'Choisissez le style d’en-tête et renseignez expéditeur et destinataire.',
      'Rédigez objet, formule d’appel, corps du courrier et signature.',
      'Ajustez police et couleur d’accent.',
      'Cliquez sur Générer la lettre PDF puis téléchargez.',
    ],
    tip: 'Laissez une ligne vide entre chaque paragraphe pour aérer la mise en page.',
  },
  'poster-to-pdf': {
    steps: [
      'Saisissez titre, sous-titre, date, lieu et texte descriptif.',
      'Sélectionnez arrière-plan, palette et code QR d’inscription optionnel.',
      'Choisissez l’orientation et la taille.',
      'Cliquez sur Créer l’affiche PDF puis téléchargez.',
    ],
    tip: 'Un titre court et percutant améliore immédiatement la lisibilité.',
  },
  'resize-image': {
    steps: [
      'Importez votre image (JPG, PNG ou WEBP).',
      'Indiquez largeur × hauteur en pixels ou cliquez sur un préréglage rapide.',
      'Sélectionnez méthode d’ajustement et format.',
      'Cliquez sur Redimensionner et téléchargez la photo.',
    ],
    tip: 'Conservez le verrouillage des proportions pour ne pas déformer les visages.',
  },
  'convert-image': {
    steps: [
      'Importez votre image source.',
      'Choisissez le format cible : PNG, JPG ou WEBP.',
      'Ajustez qualité, taille maximale ou couleur de fond pour JPG.',
      'Cliquez sur Convertir et téléchargez le fichier.',
    ],
    tip: 'Lors d’une conversion PNG transparent vers JPG, choisissez un fond blanc ou coloré.',
  },
  'crop-image': {
    steps: [
      'Importez votre image pour ouvrir l’aperçu de recadrage.',
      'Choisissez un ratio (Libre, 1:1, 16:9, 4:3, 9:16) ou rognez les bords.',
      'Réglez la position et les dimensions avec les curseurs.',
      'Cliquez sur Rogner et enregistrer puis téléchargez.',
    ],
    tip: 'Utilisez le carré 1:1 pour les photos de profil et le 16:9 pour les bannières.',
  },
  'sign-image': {
    steps: [
      'Importez la photo ou l’image du document.',
      'Dessinez votre signature, saisissez votre nom ou utilisez un tampon officiel.',
      'Réglez emplacement, taille, opacité et couleur d’encre.',
      'Cliquez sur Signer et enregistrer puis téléchargez.',
    ],
    tip: 'Le format PNG préserve une netteté parfaite sur les traits de signature.',
  },
  'color-picker': {
    steps: [
      'Importez une image ou une capture d’écran.',
      'Cliquez n’importe où sur l’image pour prélever la couleur exacte d’un pixel.',
      'Copiez les codes HEX, RGB, HSL ou CMYK en un clic.',
      'Exportez la palette complète en PNG, CSS ou JSON.',
    ],
    tip: 'Très utile pour retrouver les couleurs exactes d’un logo ou d’une maquette.',
  },
  'pdf-converter': {
    steps: [
      'Importez votre fichier PDF.',
      'Choisissez le format souhaité : Word, Excel, CSV, PowerPoint, JPG, PNG, HTML ou TXT.',
      'Configurez la plage de pages et la qualité.',
      'Cliquez sur Convertir en format choisi puis téléchargez.',
    ],
    tip: 'Changez de format de sortie à volonté sans réimporter le PDF.',
  },
  'edit-pdf': {
    steps: [
      'Importez votre document PDF.',
      'Ajoutez blocs de texte, surlignages ou annotations sur n’importe quelle page.',
      'Ajustez coordonnées, taille, couleur et opacité.',
      'Cliquez sur Appliquer les modifications et enregistrer le PDF.',
    ],
    tip: 'Vérifiez l’aperçu avant de télécharger afin de contrôler le placement.',
  },
  'pdf-reader': {
    steps: [
      'Importez n’importe quel document PDF.',
      'Cliquez sur Ouvrir et inspecter les pages PDF.',
      'Naviguez avec Préc./Suiv. et le zoom (75%–175%).',
      'Copiez le texte extrait ou téléchargez une copie si besoin.',
    ],
    tip: 'Fonctionne hors ligne dans votre navigateur en toute confidentialité.',
  },
  'pdf-form-filler': {
    steps: [
      'Importez un formulaire PDF remplissable.',
      'Les champs texte, cases à cocher et listes sont détectés automatiquement.',
      'Saisissez vos informations et choisissez ou non de verrouiller les champs.',
      'Cliquez sur Remplir et enregistrer le formulaire PDF.',
    ],
    tip: 'Verrouillez les champs avant d’envoyer des dossiers administratifs.',
  },
  'share-pdf': {
    steps: [
      'Importez le document PDF à partager.',
      'Ajoutez titre, message, niveau d’allègement et badge QR.',
      'Cliquez sur Préparer PDF et QR de partage.',
      'Cliquez sur Partager maintenant ou téléchargez le PDF et son QR.',
    ],
    tip: 'L’optimisation compacte facilite l’envoi rapide par e-mail ou messagerie.',
  },
  'request-signatures': {
    steps: [
      'Importez le contrat ou PDF à faire signer.',
      'Renseignez destinataire, date limite et style du bloc de signature.',
      'Choisissez la position du bloc et sa couleur.',
      'Cliquez sur Préparer la demande de signature PDF et téléchargez.',
    ],
    tip: 'Activez ligne de date et numéro de demande pour un rendu officiel.',
  },
  'repair-pdf': {
    steps: [
      'Importez un PDF corrompu ou qui refuse de s’ouvrir.',
      'Sélectionnez le mode de réparation.',
      'Cliquez sur Réparer et récupérer le PDF.',
      'Téléchargez le PDF restauré et vérifiez son ouverture.',
    ],
    tip: 'La récupération approfondie permet d’extraire les pages même si l’en-tête est abîmé.',
  },
  'upscale-image': {
    steps: [
      'Importez une image de petite taille ou basse définition.',
      'Sélectionnez le facteur (2x, 3x ou 4x) et le réglage de netteté.',
      'Choisissez le format de sortie.',
      'Cliquez sur Agrandir l’image maintenant et téléchargez.',
    ],
    tip: 'L’agrandissement 2x avec une légère netteté donne un rendu naturel.',
  },
  'remove-background': {
    steps: [
      'Importez un portrait, produit, logo ou signature.',
      'Réglez le mode, la tolérance et le lissage des bords.',
      'Choisissez fond transparent (PNG) ou couleur unie.',
      'Cliquez sur Supprimer l’arrière-plan (PNG) et téléchargez.',
    ],
    tip: 'Conservez le format PNG pour obtenir un fond transparent.',
  },
  'meme-generator': {
    steps: [
      'Importez n’importe quelle image ou modèle.',
      'Saisissez les textes du haut et du bas et choisissez la police.',
      'Vérifiez le placement.',
      'Cliquez sur Générer l’image mème puis téléchargez.',
    ],
    tip: 'Un texte blanc avec contour noir reste lisible sur n’importe quel cliché.',
  },
  'photo-editor': {
    steps: [
      'Importez la photo à retoucher.',
      'Ajustez luminosité, contraste, saturation, sépia, teinte ou filtres prédéfinis.',
      'Visualisez le résultat en temps réel dans l’aperçu.',
      'Cliquez sur Appliquer les filtres et enregistrer puis téléchargez.',
    ],
    tip: 'Un léger gain de contraste et de saturation ravive les photos ternes.',
  },
  'rotate-image': {
    steps: [
      'Importez votre photo (JPG, PNG ou WEBP).',
      'Choisissez l’angle (-90°, +90°, 180° ou libre) et les retournements.',
      'Sélectionnez le format de sortie.',
      'Cliquez sur Pivoter et retourner l’image puis téléchargez.',
    ],
    tip: 'Le miroir horizontal corrige instantanément les selfies inversés.',
  },
  'html-to-image': {
    steps: [
      'Collez votre code HTML/CSS ou importez un fichier .html.',
      'Réglez largeur, marges internes, échelle et format (PNG/JPG/WEBP).',
      'Cliquez sur Convertir HTML en image.',
      'Vérifiez le rendu et téléchargez l’image.',
    ],
    tip: 'Privilégiez le CSS en ligne dans le HTML pour des couleurs fidèles.',
  },
  'watermark-image': {
    steps: [
      'Importez l’image à protéger ou marquer.',
      'Choisissez filigrane texte ou logo et ajustez opacité, angle et position.',
      'Sélectionnez le format et la qualité.',
      'Cliquez sur Filigraner la photo puis téléchargez.',
    ],
    tip: 'Utilisez le motif répété pour protéger vos épreuves.',
  },
  'blur-face': {
    steps: [
      'Importez une photo contenant des visages, plaques ou données privées.',
      'Cliquez sur l’aperçu pour placer une ou plusieurs zones à masquer.',
      'Choisissez le style (Flou gaussien, Mosaïque ou Bande noire) et l’intensité.',
      'Cliquez sur Appliquer le flou de confidentialité et téléchargez.',
    ],
    tip: 'Ajoutez autant de zones que nécessaire pour masquer plusieurs visages.',
  },
};

export function createDocGuideFr(label: string, ext: string): ToolHowToGuide {
  return {
    steps: [
      `Importez votre fichier ${label} (${ext}) dans la zone de dépôt.`,
      'Réglez orientation, taille de police, marges et numéros de page.',
      'Cliquez sur le bouton de conversion pour générer le PDF dans votre navigateur.',
      'Vérifiez l’aperçu de la page 1 puis cliquez sur Télécharger.',
    ],
    tip: `Pour les tableaux larges en ${ext}, sélectionnez l’orientation Paysage.`,
  };
}

export function fallbackGuideFr(isFormOrText: boolean): ToolHowToGuide {
  return {
    steps: [
      isFormOrText
        ? 'Saisissez vos informations ou votre texte dans le panneau ci-dessus.'
        : 'Importez vos fichiers via la zone de dépôt ci-dessus.',
      'Ajustez les options et paramètres selon vos besoins.',
      'Cliquez sur le bouton d’action principal pour lancer le traitement.',
      'Vérifiez l’aperçu puis cliquez sur Télécharger pour enregistrer.',
    ],
    tip: 'Tout s’exécute localement dans votre navigateur pour garantir votre confidentialité.',
  };
}
