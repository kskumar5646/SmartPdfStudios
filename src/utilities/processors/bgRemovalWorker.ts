/// <reference lib="webworker" />

import { BgAiModelVariant, runPermissiveOnnxCutout } from './bgOnnxCore';

/**
 * Dedicated Off-Main-Thread Web Worker for Permissive Open-Source Neural Background Removal
 * (ONNX Runtime Web [MIT] + U²-Netp / IS-Net [Apache-2.0] — zero AGPL code).
 */

export interface BgWorkerRequest {
  id: number;
  imageBlob: Blob;
  model: BgAiModelVariant;
}

export type BgWorkerResponse =
  | {
      id: number;
      type: 'progress';
      percent: number;
      stageMessage: string;
    }
  | {
      id: number;
      type: 'result';
      alphaBuffer: ArrayBuffer;
      width: number;
      height: number;
    }
  | {
      id: number;
      type: 'error';
      message: string;
    };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<BgWorkerRequest>) => {
  const { id, imageBlob, model } = event.data;

  try {
    ctx.postMessage({
      id,
      type: 'progress',
      percent: 10,
      stageMessage: 'Starting local cutout engine...',
    } satisfies BgWorkerResponse);

    const result = await runPermissiveOnnxCutout(imageBlob, model, (percent, stageMessage) => {
      ctx.postMessage({
        id,
        type: 'progress',
        percent: Math.max(10, Math.min(88, Math.round(percent))),
        stageMessage,
      } satisfies BgWorkerResponse);
    });

    const alphaCopy = new Uint8Array(result.alpha.byteLength);
    alphaCopy.set(result.alpha);

    ctx.postMessage(
      {
        id,
        type: 'result',
        alphaBuffer: alphaCopy.buffer,
        width: result.width,
        height: result.height,
      } satisfies BgWorkerResponse,
      [alphaCopy.buffer]
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Smart cutout worker failed.';
    ctx.postMessage({
      id,
      type: 'error',
      message,
    } satisfies BgWorkerResponse);
  }
};
