declare module 'libheif-js/wasm-bundle.js' {
  export interface HeifImageData {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  }

  export interface HeifImage {
    get_width(): number;
    get_height(): number;
    display(imageData: HeifImageData, callback: (displayData: HeifImageData | null) => void): void;
    free?(): void;
  }

  export class HeifDecoder {
    decode(data: Uint8Array): HeifImage[];
  }

  const libheif: {
    HeifDecoder: new () => HeifDecoder;
  };
  export default libheif;
}
