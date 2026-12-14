import { PDFArray, type PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib';

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

export async function createSyntheticDirtyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Secret Financial Report');
  doc.setAuthor('Nguyen Van A');
  doc.setSubject('Confidential Contract');
  doc.setKeywords(['secret', 'cccd', 'internal']);
  doc.setCreator('Synthetic PDF Writer 2.0');
  doc.setProducer('Synthetic Producer Engine');
  doc.setCreationDate(new Date('2026-01-15T10:30:00Z'));
  doc.setModificationDate(new Date('2026-01-16T11:45:00Z'));

  const page = doc.addPage([400, 300]);
  page.drawText('ExifScrub Synthetic PDF Page 1', { x: 40, y: 200, size: 16 });

  // Attach XMP Metadata stream to Catalog
  const xmpXml =
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" dc:creator="XmpSecretAuthor"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
  const xmpStream = doc.context.flateStream(asciiBytes(xmpXml), {
    Type: PDFName.of('Metadata'),
    Subtype: PDFName.of('XML'),
  });
  const xmpRef = doc.context.register(xmpStream);
  doc.catalog.set(PDFName.of('Metadata'), xmpRef);

  // Attach OpenAction JavaScript
  const jsDict = doc.context.obj({
    S: PDFName.of('JavaScript'),
    JS: PDFString.of('app.alert("SyntheticJS");'),
  });
  doc.catalog.set(PDFName.of('OpenAction'), jsDict);

  // Attach Catalog /Names with EmbeddedFiles & JavaScript
  const namesDict = doc.context.obj({
    EmbeddedFiles: doc.context.obj({
      Names: PDFArray.withContext(doc.context),
    }),
    JavaScript: doc.context.obj({
      Names: PDFArray.withContext(doc.context),
    }),
  });
  doc.catalog.set(PDFName.of('Names'), namesDict);

  // Attach Page /Thumb
  const thumbStream = doc.context.flateStream(new Uint8Array([128, 128, 128]), {
    Width: 1,
    Height: 1,
    BitsPerComponent: 8,
    ColorSpace: PDFName.of('DeviceRGB'),
  });
  page.node.set(PDFName.of('Thumb'), doc.context.register(thumbStream));

  // Set explicit Trailer ID
  doc.context.trailerInfo.ID = doc.context.obj([
    PDFHexString.of('0123456789ABCDEF0123456789ABCDEF'),
    PDFHexString.of('FEDCBA9876543210FEDCBA9876543210'),
  ]);

  const baseBytes = await doc.save({ useObjectStreams: false });

  // Append a synthetic incremental update comment/revision simulating leftover prior edit history
  const incrementalTail = asciiBytes('\n% IncrementalUpdateSecretAuthor=OldHiddenRevision\n%%EOF\n');
  const combined = new Uint8Array(baseBytes.length + incrementalTail.length);
  combined.set(baseBytes, 0);
  combined.set(incrementalTail, baseBytes.length);
  return combined;
}

export async function createEncryptedMarkerPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  const encryptDict: PDFDict = doc.context.obj({
    Filter: PDFName.of('Standard'),
    V: 2,
    R: 3,
    Length: 128,
    P: -4,
  });
  doc.context.trailerInfo.Encrypt = doc.context.register(encryptDict);
  return await doc.save({ useObjectStreams: false });
}
