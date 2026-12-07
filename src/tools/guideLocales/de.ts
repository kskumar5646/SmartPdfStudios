import { ToolHowToGuide } from '../toolGuides';

export const GUIDE_DE: Record<string, ToolHowToGuide> = {
  'image-compressor': {
    steps: [
      'Laden Sie Ihr Foto (JPG, PNG oder WEBP) über den Upload-Bereich hoch.',
      'Wählen Sie Qualitätsmodus (%) oder Zielgröße (KB): 15 KB, 20 KB, 50 KB oder eigenen Wert.',
      'Aktivieren Sie "Sharp Photo" und Kantenschärfung für klare Gesichter und Texte ohne Unschärfe.',
      'Klicken Sie auf Komprimieren, prüfen Sie die Dateigröße und klicken Sie auf Herunterladen.',
    ],
    tip: 'Für 20-KB-Uploads liefern JPG oder WEBP mit dem Modus "Sharp Photo" die schärfsten Ergebnisse.',
  },
  'merge-pdf': {
    steps: [
      'Laden Sie zwei oder mehr PDF-Dateien in der gewünschten Reihenfolge hoch.',
      'Ordnen Sie die Dateien über die Pfeiltasten und wählen Sie optional einheitliche Seitengrößen.',
      'Geben Sie bei Bedarf einen Dateinamen, ein Inhaltsverzeichnis oder Seitenzahlen an.',
      'Klicken Sie auf PDF-Dateien zusammenführen und laden Sie das kombinierte PDF herunter.',
    ],
    tip: 'Überprüfen Sie die Dateireihenfolge vor dem Zusammenführen.',
  },
  'compress-pdf': {
    steps: [
      'Laden Sie eine oder mehrere PDF-Dateien hoch (mehrere Dateien werden als ZIP gepackt).',
      'Wählen Sie den Komprimierungsmodus: Smart Auto, Verlustfrei, Bildkomprimierung oder Zielgröße (KB/MB).',
      'Passen Sie bei Bedarf DPI, Qualität, Graustufen oder Seitenbereich an.',
      'Klicken Sie auf PDF komprimieren, prüfen Sie die Ersparnis und laden Sie das Ergebnis herunter.',
    ],
    tip: 'Verwenden Sie Verlustfrei für maximale Textschärfe oder Zielgröße für feste Upload-Limits.',
  },
  'pdf-to-word': {
    steps: [
      'Laden Sie das PDF-Dokument hoch, das in ein bearbeitbares Word-Dokument (.docx) umgewandelt werden soll.',
      'Wählen Sie Layout-Modus, Schriftart und Seitenumbruch-Optionen.',
      'Klicken Sie auf In Word (.doc / .docx) umwandeln.',
      'Laden Sie die generierte .docx-Datei herunter und bearbeiten Sie sie frei.',
    ],
    tip: 'Bei gescannten Bild-PDFs führen Sie zuerst OCR PDF aus.',
  },
  'pdf-to-jpg': {
    steps: [
      'Laden Sie Ihr PDF hoch, um Seiten als hochauflösende JPG-Bilder zu speichern.',
      'Wählen Sie DPI-Auflösung, JPG-Qualität und Seitenbereich.',
      'Klicken Sie auf In JPG-Bilder umwandeln.',
      'Laden Sie einzelne Seiten aus der Galerie oder alle zusammen als ZIP herunter.',
    ],
    tip: 'Wählen Sie 200+ DPI für druckreife Dokumentbilder.',
  },
  'pdf-to-png': {
    steps: [
      'Laden Sie Ihr PDF hoch, um Seiten in verlustfreie PNG-Bilder zu konvertieren.',
      'Wählen Sie Auflösung und gewünschten Seitenbereich.',
      'Klicken Sie auf In PNG-Bilder umwandeln.',
      'Laden Sie einzelne Seiten oder das komplette ZIP-Archiv herunter.',
    ],
    tip: 'PNG hält Diagramme und feine Textkanten schärfer als JPG.',
  },
  'split-pdf': {
    steps: [
      'Laden Sie Ihr mehrseitiges PDF-Dokument hoch.',
      'Wählen Sie die Aufteilungsmethode: Bereich extrahieren, Jede Seite, Feste Blöcke oder Mehrfachbereiche.',
      'Geben Sie die gewünschten Seitenzahlen ein (z. B. 1-3, 5, 7-9).',
      'Klicken Sie auf Seiten teilen & extrahieren und laden Sie das PDF oder ZIP herunter.',
    ],
    tip: 'Nutzen Sie Mehrfachbereiche wie "1-3, 6-10", um mehrere Kapitel auf einmal zu trennen.',
  },
  'pdf-to-excel': {
    steps: [
      'Laden Sie ein PDF mit Tabellen oder strukturierten Datenzeilen hoch.',
      'Wählen Sie Trennzeichen, Tabellenblatt-Modus und Seitenbereich.',
      'Klicken Sie auf In Excel (.xlsx) extrahieren.',
      'Laden Sie die .xlsx-Arbeitsmappe herunter und öffnen Sie sie in Excel.',
    ],
    tip: 'Mehrseitige Tabellen lassen sich wahlweise auf ein Blatt oder je Seite trennen.',
  },
  'jpg-to-pdf': {
    steps: [
      'Laden Sie ein oder mehrere Fotos (JPG, PNG, WEBP) in der richtigen Reihenfolge hoch.',
      'Wählen Sie Papiergröße (A4, Letter, An Bild anpassen), Ausrichtung und Ränder.',
      'Passen Sie die Reihenfolge der Bilder bei Bedarf an.',
      'Klicken Sie auf Bilder in PDF umwandeln und laden Sie das PDF herunter.',
    ],
    tip: 'Wählen Sie "An Bildgröße anpassen", um weiße Ränder bei Scans zu vermeiden.',
  },
  'rotate-pdf': {
    steps: [
      'Laden Sie das PDF mit falsch ausgerichteten Seiten hoch.',
      'Wählen Sie Drehwinkel (90°, 180°, 270°), Richtung und Seitenbereich.',
      'Sie können auch einzelne Seiten in der Vorschau individuell drehen.',
      'Klicken Sie auf Seiten drehen und laden Sie das korrigierte PDF herunter.',
    ],
    tip: 'Nutzen Sie "Nur Querformat" oder benutzerdefinierte Seitenbereiche für einzelne schiefe Seiten.',
  },
  'watermark-pdf': {
    steps: [
      'Laden Sie Ihr PDF-Dokument hoch.',
      'Wählen Sie ein Text-Wasserzeichen oder ein Bild-/Logo-Wasserzeichen.',
      'Passen Sie Transparenz, Winkel, Position, Farbe und Seitenumfang an.',
      'Klicken Sie auf Wasserzeichen anwenden und laden Sie das PDF herunter.',
    ],
    tip: 'Verwenden Sie den Kachel-Modus mit 25%–35% Deckkraft für ganzseitigen Schutz.',
  },
  'page-numbers': {
    steps: [
      'Laden Sie Ihre PDF-Datei hoch.',
      'Wählen Sie Position, Nummerierungsstil und Startnummer.',
      'Legen Sie Schriftgröße, Farbe, Ränder und optional das Überspringen des Deckblatts fest.',
      'Klicken Sie auf Seitenzahlen hinzufügen und laden Sie das PDF herunter.',
    ],
    tip: 'Aktivieren Sie "Deckblatt überspringen", wenn Seite 1 ein Titelblatt ist.',
  },
  'crop-pdf': {
    steps: [
      'Laden Sie Ihr PDF-Dokument hoch.',
      'Stellen Sie die Zuschnittränder für Oben, Unten, Links und Rechts ein.',
      'Wählen Sie, ob der Zuschnitt für alle oder nur bestimmte Seiten gilt.',
      'Klicken Sie auf PDF-Seiten zuschneiden und laden Sie das Ergebnis herunter.',
    ],
    tip: 'Ideal zum Entfernen schwarzer Scannerränder oder großer weißer Ränder.',
  },
  'resize-pdf': {
    steps: [
      'Laden Sie Ihr PDF-Dokument hoch.',
      'Wählen Sie das Zielformat (A4, A3, A5, Letter, Legal) und den Skalierungsmodus.',
      'Legen Sie Ausrichtung und Ränder fest.',
      'Klicken Sie auf PDF skalieren und laden Sie das einheitliche Dokument herunter.',
    ],
    tip: 'Wandeln Sie US-Letter-Dokumente vor dem Drucken einfach in A4 um.',
  },
  'remove-pages': {
    steps: [
      'Laden Sie die PDF-Datei hoch.',
      'Klicken Sie in der Vorschau auf zu löschende Seiten oder geben Sie Seitenzahlen (z. B. 2, 4-6) ein.',
      'Prüfen Sie die verbleibende Seitenanzahl.',
      'Klicken Sie auf Ausgewählte Seiten entfernen und laden Sie das bereinigte PDF herunter.',
    ],
    tip: 'Über die Vorschaubilder lassen sich leere oder doppelte Seiten leicht erkennen.',
  },
  'duplicate-pages': {
    steps: [
      'Laden Sie Ihr PDF-Dokument hoch.',
      'Wählen Sie die gewünschten Seiten und die Anzahl der Kopien.',
      'Legen Sie fest, ob die Kopien direkt daneben oder am Ende eingefügt werden.',
      'Klicken Sie auf PDF-Seiten duplizieren und laden Sie das PDF herunter.',
    ],
    tip: 'Praktisch, wenn Sie mehrere Druckexemplare von Formularen oder Belegen benötigen.',
  },
  'organize-pdf': {
    steps: [
      'Laden Sie Ihr PDF hoch, um alle Seitenvorschauen anzuzeigen.',
      'Sortieren, drehen, duplizieren oder entfernen Sie Seiten nach Bedarf.',
      'Überprüfen Sie die neue Reihenfolge.',
      'Klicken Sie auf Sortiertes PDF speichern und laden Sie es herunter.',
    ],
    tip: 'Kombinieren Sie Drehen, Neuanordnen und Löschen in einem einzigen Durchgang.',
  },
  'ocr-pdf': {
    steps: [
      'Laden Sie ein gescanntes oder bildbasiertes PDF hoch.',
      'Wählen Sie die Dokumentsprache und den Seitenbereich.',
      'Klicken Sie auf OCR-Erkennung starten.',
      'Kopieren Sie den erkannten Text oder laden Sie das Ergebnis herunter.',
    ],
    tip: 'Wählen Sie bei mehrsprachigen Scans die passende Sprachkombination für höchste Genauigkeit.',
  },
  'image-ocr': {
    steps: [
      'Laden Sie ein Foto oder einen Screenshot mit Text hoch.',
      'Wählen Sie OCR-Sprache, Kontrastfilter und Ausgabeformat.',
      'Klicken Sie auf Text aus Bild extrahieren.',
      'Kopieren Sie den Text oder laden Sie ihn als TXT, Markdown oder JSON herunter.',
    ],
    tip: 'Nutzen Sie den Kontrast-Boost bei schwach beleuchteten Belegen oder Notizen.',
  },
  'text-to-pdf': {
    steps: [
      'Geben Sie Ihren Text ein oder laden Sie eine .txt-Datei hoch.',
      'Lassen Sie "Überschriften automatisch erkennen" aktiv, um Titel automatisch fett darzustellen.',
      'Wählen Sie Textfarbe, Überschriftenfarbe, Schriftart und optional bearbeitbare PDF-Felder.',
      'Klicken Sie auf PDF aus Text erstellen und laden Sie das PDF herunter.',
    ],
    tip: 'Kurze Überschriften und nummerierte Titel werden automatisch fett hervorgehoben.',
  },
  'html-to-pdf': {
    steps: [
      'Fügen Sie HTML-Code ein oder laden Sie eine .html/.htm-Datei hoch.',
      'Konfigurieren Sie Ausrichtung, Schriftgröße und Seitenzahlen.',
      'Klicken Sie auf HTML in PDF umwandeln.',
      'Prüfen Sie Seite 1 in der Vorschau und laden Sie das PDF herunter.',
    ],
    tip: 'Saubere <h1>-, <p>- und <table>-Tags sorgen für ein klares Seitenlayout.',
  },
  'word-to-pdf': {
    steps: [
      'Laden Sie Ihre Word-Datei (.docx oder .doc) hoch.',
      'Passen Sie Schriftgröße, Ränder und Ausrichtung an.',
      'Klicken Sie auf Word in PDF umwandeln.',
      'Laden Sie das druckfertige PDF-Dokument herunter.',
    ],
    tip: 'Standard-.docx-Dateien behalten Absätze, Überschriften und Aufzählungen bei.',
  },
  'excel-to-pdf': {
    steps: [
      'Laden Sie Ihre Excel-Datei (.xlsx, .xls oder .csv) hoch.',
      'Wählen Sie Ausrichtung (Querformat für breite Tabellen) und Papiergröße.',
      'Klicken Sie auf Excel in PDF umwandeln.',
      'Laden Sie den sauber formatierten PDF-Bericht herunter.',
    ],
    tip: 'Bei Tabellen mit mehr als 5 Spalten empfiehlt sich das Querformat.',
  },
  'powerpoint-to-pdf': {
    steps: [
      'Laden Sie Ihre PowerPoint-Präsentation (.pptx oder .ppt) hoch.',
      'Wählen Sie Layout-Modus und optionales Design.',
      'Klicken Sie auf In PDF (.pdf) konvertieren.',
      'Laden Sie das fertige PDF-Deck herunter.',
    ],
    tip: 'Ideal zum Teilen von Präsentationen, wenn Empfänger kein PowerPoint installiert haben.',
  },
  'pdf-to-powerpoint': {
    steps: [
      'Laden Sie das PDF hoch, das in Folien konvertiert werden soll.',
      'Wählen Sie Modus (Hybrid, Bearbeitbarer Text oder Folienbilder) und Folienthema.',
      'Klicken Sie auf In PowerPoint (.pptx) umwandeln.',
      'Laden Sie die .pptx-Datei herunter und öffnen Sie sie in PowerPoint.',
    ],
    tip: 'Wählen Sie "Bearbeitbarer Text", um Aufzählungspunkte direkt anzupassen.',
  },
  'pdf-to-pdfa': {
    steps: [
      'Laden Sie das PDF für die Langzeitarchivierung hoch.',
      'Wählen Sie den ISO-Standard (PDF/A-1b oder PDF/A-2b) und ergänzen Sie Metadaten.',
      'Aktivieren Sie optional das Reduzieren von Formularen.',
      'Klicken Sie auf In Archiv-PDF/A umwandeln und laden Sie das PDF herunter.',
    ],
    tip: 'Gepflegte Titel und Autoren erleichtern spätere Archivsuchen.',
  },
  'flatten-pdf': {
    steps: [
      'Laden Sie ein PDF mit Formularfeldern, Unterschriften oder Kommentaren hoch.',
      'Wählen Sie den Reduzierungsmodus und die DPI-Qualität.',
      'Klicken Sie auf PDF-Ebenen reduzieren.',
      'Laden Sie das schreibgeschützte PDF herunter.',
    ],
    tip: 'Durch das Reduzieren werden Unterschriften und Eingaben dauerhaft vor Änderungen geschützt.',
  },
  'header-footer': {
    steps: [
      'Laden Sie Ihre PDF-Datei hoch.',
      'Geben Sie Kopf- und Fußzeilentext sowie Ausrichtung ein.',
      'Passen Sie Schriftgröße, Farbe, Trennlinie und Seitenbereich an.',
      'Klicken Sie auf Kopf- & Fußzeile anwenden und laden Sie das PDF herunter.',
    ],
    tip: 'Perfekt für einheitliche Firmennamen oder Vertraulichkeitshinweise.',
  },
  'pdf-annotation': {
    steps: [
      'Laden Sie das PDF zum Kommentieren oder Markieren hoch.',
      'Wählen Sie Notiztyp (Haftnotiz, Stempel, Markierung) und Farbe.',
      'Geben Sie Notiztext, Zielseite und Position an.',
      'Klicken Sie auf PDF-Anmerkung anwenden und laden Sie das Dokument herunter.',
    ],
    tip: 'Halbtransparente Markierungen halten den darunterliegenden Text gut lesbar.',
  },
  'sign-pdf': {
    steps: [
      'Laden Sie Ihr PDF-Dokument hoch.',
      'Wählen Sie die Methode: Unterschrift zeichnen, tippen oder offiziellen Stempel verwenden.',
      'Beim Stempel können Sie direkt in das Stempelfeld drücken oder ein echtes Stempelfoto mit automatischer Korrektur hochladen.',
      'Wählen Sie Position und Seiten, klicken Sie auf PDF signieren & stempeln und laden Sie es herunter.',
    ],
    tip: 'Spiegelverkehrte Stempelfotos werden durch Auto-Fix automatisch lesbar gedreht.',
  },
  'protect-pdf': {
    steps: [
      'Laden Sie das zu schützende PDF-Dokument hoch.',
      'Geben Sie ein Öffnungspasswort ein und bestätigen Sie es.',
      'Legen Sie Druck-, Kopier- und Bearbeitungsrechte fest.',
      'Klicken Sie auf PDF mit Passwort schützen und laden Sie das PDF herunter.',
    ],
    tip: 'Bewahren Sie das Passwort sicher auf, da die Datei ohne es nicht geöffnet werden kann.',
  },
  'unlock-pdf': {
    steps: [
      'Laden Sie die passwortgeschützte PDF-Datei hoch.',
      'Geben Sie das aktuelle PDF-Passwort ein.',
      'Klicken Sie auf PDF-Einschränkungen aufheben.',
      'Laden Sie die entsperrte Kopie herunter.',
    ],
    tip: 'Entsperren Sie nur Dokumente, für die Sie berechtigt sind.',
  },
  'redact-pdf': {
    steps: [
      'Laden Sie das PDF mit vertraulichen Inhalten hoch.',
      'Geben Sie zu schwärzende Begriffe ein oder zeichnen Sie manuelle Schwärzungsfelder.',
      'Klicken Sie auf Sensible Inhalte schwärzen.',
      'Laden Sie das geschützte PDF herunter.',
    ],
    tip: 'Aktivieren Sie die permanente Rasterung, damit verborgener Text nicht kopierbar bleibt.',
  },
  'compare-pdfs': {
    steps: [
      'Laden Sie genau zwei PDF-Dateien (Dokument A und Dokument B) hoch.',
      'Wählen Sie Vergleichsoptionen wie Groß-/Kleinschreibung oder Leerzeichen.',
      'Klicken Sie auf Beide Dokumente vergleichen.',
      'Prüfen Sie Ähnlichkeit und Unterschiede und laden Sie den Bericht herunter.',
    ],
    tip: 'Ideal zum schnellen Abgleich überarbeiteter Verträge oder Entwürfe.',
  },
  'pdf-info': {
    steps: [
      'Laden Sie ein beliebiges PDF-Dokument hoch.',
      'Klicken Sie auf PDF-Metadaten prüfen.',
      'Sehen Sie Seitenmaße, Verschlüsselung, erkannte Schriften und Wortanzahl ein.',
      'Speichern oder prüfen Sie bei Bedarf die Metadaten.',
    ],
    tip: 'Prüfen Sie vor dem Druck schnell, ob ein Dokument A4 oder Letter ist.',
  },
  'search-pdf': {
    steps: [
      'Laden Sie Ihr PDF-Dokument hoch.',
      'Geben Sie Suchbegriff oder RegEx-Muster ein.',
      'Klicken Sie auf PDF-Inhalt durchsuchen.',
      'Prüfen Sie Treffer nach Seiten und laden Sie bei Bedarf den Bericht herunter.',
    ],
    tip: 'Zu jedem Treffer wird Textkontext angezeigt, damit Sie sofort die richtige Seite finden.',
  },
  'scan-to-pdf': {
    steps: [
      'Nutzen Sie Ihre Gerätekamera oder laden Sie gescannte Fotos hoch.',
      'Wenden Sie Dokumentfilter (Magic Scan, Schwarzweiß, Graustufen) an.',
      'Wählen Sie Seitenformat und Qualität.',
      'Klicken Sie auf Gescanntes PDF erstellen und laden Sie es herunter.',
    ],
    tip: 'Der Schwarzweiß-Kontrastmodus macht Belege und Notizen besonders gut lesbar.',
  },
  'qr-code-to-pdf': {
    steps: [
      'Geben Sie URL, Text oder Kontaktdaten für den QR-Code ein.',
      'Passen Sie Überschrift, Rasterlayout und Papiergröße an.',
      'Klicken Sie auf QR-Code-PDF erstellen.',
      'Laden Sie das druckfertige PDF herunter.',
    ],
    tip: 'Drucken Sie gleich 4 oder 6 QR-Etiketten auf einem Blatt für Aushänge oder Tische.',
  },
  'qr-code-maker': {
    steps: [
      'Geben Sie eine URL, WLAN-Daten, E-Mail oder Text ein.',
      'Wählen Sie Farben, Größe, Modulstil und Bildformat (PNG/JPG/WEBP/SVG).',
      'Klicken Sie auf QR-Code generieren.',
      'Laden Sie die gestochen scharfe QR-Grafik herunter.',
    ],
    tip: 'Dunkler Code auf hellem Hintergrund sorgt für sofortige Erkennung durch jede Kamera.',
  },
  'barcode-maker': {
    steps: [
      'Geben Sie Ihre Artikelnummer (SKU) oder Produktziffern ein.',
      'Wählen Sie das Barcode-Format (Code 128, EAN-13, UPC-A, Code 39) und Farben.',
      'Wählen Sie das Ausgabeformat.',
      'Klicken Sie auf Barcode generieren und laden Sie ihn herunter.',
    ],
    tip: 'Code 128 unterstützt Buchstaben und Zahlen; EAN-13 benötigt 12–13 Ziffern.',
  },
  'invoice-maker': {
    steps: [
      'Tragen Sie Ihre Firmendaten, Kundendaten, Rechnungsnummer und Datum ein.',
      'Fügen Sie Positionen mit Menge, Preis, Steuer und Rabatt hinzu.',
      'Wählen Sie Akzentfarbe und Statusstempel.',
      'Klicken Sie auf Rechnung als PDF erstellen und laden Sie das PDF herunter.',
    ],
    tip: 'Zwischensummen, Steuern und Restbetrag werden automatisch berechnet.',
  },
  'resume-builder': {
    steps: [
      'Geben Sie Name, Berufstitel, Kontaktdaten, Kurzprofil und optionales Foto ein.',
      'Ergänzen Sie Berufserfahrung, Ausbildung, Kenntnisse und Sprachen.',
      'Wählen Sie Vorlage und Designfarbe.',
      'Klicken Sie auf Lebenslauf-PDF erstellen und laden Sie Ihren Lebenslauf herunter.',
    ],
    tip: 'Verwenden Sie prägnante Aufzählungspunkte mit messbaren Erfolgen.',
  },
  'certificate-maker': {
    steps: [
      'Laden Sie optional ein Referenzbild hoch, um Farben und Stil automatisch zu übernehmen.',
      'Passen Sie Empfängername, Organisation, Titel, Datum und Unterzeichner an.',
      'Wählen Sie Farbthema, Rahmenmuster, Hintergrund, Schriftart und Siegel in der Live-Vorschau.',
      'Klicken Sie auf Zertifikat-PDF erstellen und laden Sie das druckfertige Zertifikat herunter.',
    ],
    tip: 'Mit "Inspiriertes Design erstellen" kombinieren Sie hochgeladene Farbpaletten mit gestochen scharfer Schrift.',
  },
  'letter-to-pdf': {
    steps: [
      'Wählen Sie den Briefkopf-Stil und füllen Sie Absender und Empfänger aus.',
      'Verfassen Sie Betreff, Anrede, Brieftext und Grußformel.',
      'Passen Sie Schriftart, Akzentfarbe und Ränder an.',
      'Klicken Sie auf Brief-PDF generieren und laden Sie das Dokument herunter.',
    ],
    tip: 'Trennen Sie Absätze mit einer Leerzeile für saubere Abstände.',
  },
  'poster-to-pdf': {
    steps: [
      'Geben Sie Titel, Untertitel, Datum/Uhrzeit, Ort und Beschreibung ein.',
      'Wählen Sie Design-Hintergrund, Farben und optional einen Registrierungs-QR-Code.',
      'Passen Sie Ausrichtung und Format an.',
      'Klicken Sie auf Poster-PDF erstellen und laden Sie das Plakat herunter.',
    ],
    tip: 'Kurze, prägnante Überschriften fallen auf gedruckten und digitalen Plakaten sofort auf.',
  },
  'resize-image': {
    steps: [
      'Laden Sie Ihr Bild (JPG, PNG oder WEBP) hoch.',
      'Legen Sie Breite × Höhe in Pixeln fest oder nutzen Sie die Prozent-/Social-Presets.',
      'Wählen Sie Anpassungsmodus und Ausgabeformat.',
      'Klicken Sie auf Größe ändern und laden Sie das Bild herunter.',
    ],
    tip: 'Lassen Sie das Seitenverhältnis gesperrt, damit Gesichter und Logos nicht verzerrt werden.',
  },
  'convert-image': {
    steps: [
      'Laden Sie Ihre Bilddatei hoch.',
      'Wählen Sie das Zielformat: PNG, JPG oder WEBP.',
      'Passen Sie Qualität, Maximalgröße oder JPG-Hintergrundfarbe an.',
      'Klicken Sie auf Konvertieren und laden Sie die neue Datei herunter.',
    ],
    tip: 'Wählen Sie bei Umwandlung von transparentem PNG in JPG eine weiße oder passende Hintergrundfarbe.',
  },
  'crop-image': {
    steps: [
      'Laden Sie Ihr Bild für die Live-Zuschnittvorschau hoch.',
      'Wählen Sie ein Seitenverhältnis (Frei, 1:1, 16:9, 4:3, 9:16) oder passen Sie die Ränder an.',
      'Verschieben und skalieren Sie den Ausschnitt nach Wunsch.',
      'Klicken Sie auf Bild zuschneiden & speichern und laden Sie es herunter.',
    ],
    tip: 'Nutzen Sie 1:1 für Profilbilder und 16:9 für Banner oder Vorschaubilder.',
  },
  'sign-image': {
    steps: [
      'Laden Sie Ihr Bild, Dokumentfoto oder Zertifikat hoch.',
      'Zeichnen Sie Ihre Signatur, geben Sie Ihren Namen ein oder verwenden Sie einen offiziellen Stempel.',
      'Stellen Sie Position, Größe, Transparenz und Tintenfarbe ein.',
      'Klicken Sie auf Bild signieren & speichern und laden Sie das Ergebnis herunter.',
    ],
    tip: 'Das PNG-Format erhält besonders scharfe Tintenkanten.',
  },
  'color-picker': {
    steps: [
      'Laden Sie ein Bild oder einen Screenshot hoch.',
      'Klicken Sie auf einen beliebigen Pixel im Bild, um dessen genauen Farbwert auszulesen.',
      'Kopieren Sie HEX-, RGB-, HSL- oder CMYK-Werte mit einem Klick.',
      'Exportieren Sie die Farbpalette optional als PNG, CSS oder JSON.',
    ],
    tip: 'Ideal zum Übernehmen exakter Markenfarben aus Logos oder Designs.',
  },
  'pdf-converter': {
    steps: [
      'Laden Sie Ihre PDF-Datei hoch.',
      'Wählen Sie das gewünschte Zielformat: Word, Excel, CSV, PowerPoint, JPG, PNG, HTML oder TXT.',
      'Legen Sie Seitenbereich und Qualitätsoptionen fest.',
      'Klicken Sie auf PDF konvertieren und laden Sie das Ergebnis herunter.',
    ],
    tip: 'Wechseln Sie Formate direkt an einem Ort ohne erneuten Upload.',
  },
  'edit-pdf': {
    steps: [
      'Laden Sie Ihr PDF-Dokument hoch.',
      'Fügen Sie auf beliebigen Seiten Textblöcke, Markierungen oder Felder hinzu.',
      'Passen Sie Position, Schriftgröße, Farbe und Deckkraft an.',
      'Klicken Sie auf Bearbeitetes PDF speichern und laden Sie es herunter.',
    ],
    tip: 'Prüfen Sie vor dem Download die Seitenvorschau zur Kontrolle der Ausrichtung.',
  },
  'pdf-reader': {
    steps: [
      'Laden Sie ein beliebiges PDF-Dokument hoch.',
      'Klicken Sie auf PDF-Seiten öffnen & prüfen.',
      'Nutzen Sie Zurück/Weiter und die Zoom-Tasten (75%–175%) zum bequemen Lesen.',
      'Kopieren Sie bei Bedarf extrahierten Text oder laden Sie das Dokument herunter.',
    ],
    tip: 'Funktioniert vollständig lokal im Browser ohne Server-Upload.',
  },
  'pdf-form-filler': {
    steps: [
      'Laden Sie ein ausfüllbares PDF-Formular hoch.',
      'Die erkannten Textfelder, Kontrollkästchen und Auswahlmenüs erscheinen automatisch.',
      'Füllen Sie alle Felder aus und wählen Sie optional, ob diese gesperrt werden sollen.',
      'Klicken Sie auf PDF-Formular ausfüllen & speichern.',
    ],
    tip: 'Sperren/reduzieren Sie Felder vor dem Einreichen ausgefüllter Behördenformulare.',
  },
  'share-pdf': {
    steps: [
      'Laden Sie das PDF-Dokument hoch, das Sie teilen möchten.',
      'Geben Sie Titel, Notiz, Optimierungsstufe und optionale QR-Optionen an.',
      'Klicken Sie auf PDF & Share-QR vorbereiten.',
      'Klicken Sie auf Jetzt teilen oder laden Sie PDF und QR-Badge herunter.',
    ],
    tip: 'Die kompakte Optimierung ermöglicht schnellen Versand per WhatsApp oder E-Mail.',
  },
  'request-signatures': {
    steps: [
      'Laden Sie den Vertrag oder das Dokument hoch.',
      'Geben Sie Empfängerdaten, Frist und Stil des Signaturblocks an.',
      'Wählen Sie die Platzierung und Akzentfarbe.',
      'Klicken Sie auf Signaturanforderungs-PDF erstellen und laden Sie es herunter.',
    ],
    tip: 'Aktivieren Sie Datumszeile und Anforderungs-ID für ein formelles Layout.',
  },
  'repair-pdf': {
    steps: [
      'Laden Sie eine beschädigte oder nicht lesbare PDF-Datei hoch.',
      'Wählen Sie den Reparaturmodus.',
      'Klicken Sie auf PDF reparieren & wiederherstellen.',
      'Laden Sie das reparierte PDF herunter und überprüfen Sie es.',
    ],
    tip: 'Die Tiefenwiederherstellung rettet lesbare Seiten auch bei defekten Dateiköpfen.',
  },
  'upscale-image': {
    steps: [
      'Laden Sie ein kleines oder niedrig aufgelöstes Bild hoch.',
      'Wählen Sie den Vergrößerungsfaktor (2x, 3x oder 4x) sowie Kantenschärfung.',
      'Wählen Sie das Ausgabeformat.',
      'Klicken Sie auf Bild jetzt vergrößern und laden Sie die HD-Version herunter.',
    ],
    tip: '2x-Upscaling mit leichter Kantenschärfung liefert besonders natürliche Ergebnisse.',
  },
  'remove-background': {
    steps: [
      'Laden Sie ein Porträt, Produktfoto, Logo oder eine Unterschrift hoch.',
      'Wählen Sie Modus, Toleranz und Kantenglättung.',
      'Entscheiden Sie sich für transparentes PNG oder einen einfarbigen Hintergrund.',
      'Klicken Sie auf Hintergrund entfernen (PNG) und laden Sie das Bild herunter.',
    ],
    tip: 'Für einen transparenten Hintergrund muss das Ausgabeformat auf PNG stehen.',
  },
  'meme-generator': {
    steps: [
      'Laden Sie ein Bild oder eine Vorlage hoch.',
      'Geben Sie oberen und unteren Text ein und wählen Sie Schriftart und Größe.',
      'Prüfen Sie die Textposition.',
      'Klicken Sie auf Meme-Bild generieren und laden Sie es herunter.',
    ],
    tip: 'Weißer Fettdruck mit schwarzem Rand bleibt auf jedem Motiv klar lesbar.',
  },
  'photo-editor': {
    steps: [
      'Laden Sie das Foto hoch, das Sie bearbeiten möchten.',
      'Passen Sie Helligkeit, Kontrast, Sättigung, Sepia, Farbton oder Filter an.',
      'Verfolgen Sie die Änderungen direkt in der Live-Vorschau.',
      'Klicken Sie auf Filter anwenden & Foto speichern.',
    ],
    tip: 'Leichter Kontrast- und Sättigungszuwachs belebt blasse Handyfotos.',
  },
  'rotate-image': {
    steps: [
      'Laden Sie Ihr Foto (JPG, PNG oder WEBP) hoch.',
      'Wählen Sie den Drehwinkel (-90°, +90°, 180° oder frei) und Spiegelungen.',
      'Wählen Sie das Ausgabeformat.',
      'Klicken Sie auf Bild drehen & spiegeln und laden Sie das Bild herunter.',
    ],
    tip: 'Spiegeln Sie horizontal, um spiegelverkehrte Selfie-Aufnahmen zu korrigieren.',
  },
  'html-to-image': {
    steps: [
      'Fügen Sie HTML/CSS-Code ein oder laden Sie eine .html-Datei hoch.',
      'Stellen Sie Breite, Innenabstand, Skalierung und Bildformat (PNG/JPG/WEBP) ein.',
      'Klicken Sie auf HTML als Bild rendern.',
      'Prüfen Sie das erzeugte Bild und laden Sie es herunter.',
    ],
    tip: 'Inline-CSS im HTML-Snippet garantiert exakte Farben und Abstände.',
  },
  'watermark-image': {
    steps: [
      'Laden Sie das Foto hoch, das geschützt werden soll.',
      'Wählen Sie Text oder Logo und passen Sie Deckkraft, Winkel und Position an.',
      'Wählen Sie Bildformat und Qualität.',
      'Klicken Sie auf Foto mit Wasserzeichen versehen und laden Sie es herunter.',
    ],
    tip: 'Verwenden Sie Kachelmuster für Vorschauen und Eck-Logos für fertige Beiträge.',
  },
  'blur-face': {
    steps: [
      'Laden Sie ein Foto mit Gesichtern, Kennzeichen oder vertraulichen Details hoch.',
      'Klicken Sie in die Vorschau, um Weichzeichnungsbereiche hinzuzufügen.',
      'Wählen Sie Stil (Gaußsche Unschärfe, Pixel-Mosaik oder Schwarzer Balken) und Stärke.',
      'Klicken Sie auf Datenschutz-Unschärfe anwenden und laden Sie das Foto herunter.',
    ],
    tip: 'Sie können mehrere unabhängige Bereiche auf einem Foto abdecken.',
  },
};

export function createDocGuideDe(label: string, ext: string): ToolHowToGuide {
  return {
    steps: [
      `Laden Sie Ihre ${label}-Datei (${ext}) im Upload-Bereich hoch.`,
      'Passen Sie Seitenausrichtung, Schriftgröße, Ränder und Seitenzahlen an.',
      'Klicken Sie auf die Konvertierungs-Schaltfläche für das lokale Rendering im Browser.',
      'Prüfen Sie Seite 1 in der Vorschau und klicken Sie auf Herunterladen.',
    ],
    tip: `Für breite Tabellen in ${ext} empfiehlt sich das Querformat.`,
  };
}

export function fallbackGuideDe(isFormOrText: boolean): ToolHowToGuide {
  return {
    steps: [
      isFormOrText
        ? 'Geben Sie Ihre Daten oder Ihren Text im Eingabefeld oben ein.'
        : 'Laden Sie Ihre Datei(en) über den Upload-Bereich oben hoch.',
      'Passen Sie die gewünschten Tool-Einstellungen und Ausgabeoptionen an.',
      'Klicken Sie auf die Hauptaktionstaste, um die Verarbeitung zu starten.',
      'Prüfen Sie die Ausgabevorschau und klicken Sie zum Speichern auf Herunterladen.',
    ],
    tip: 'Die gesamte Verarbeitung erfolgt privat und sicher direkt in Ihrem Browser.',
  };
}
