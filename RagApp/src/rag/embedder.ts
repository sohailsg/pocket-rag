import {initLlama, type LlamaContext} from 'llama.rn';
import {l2Normalize} from './vec';

export const MINILM_PATH = '/data/data/com.ragapp/files/minilm.gguf';
export const MINILM_NAME = 'all-MiniLM-L6-v2-f16';
export const GEMMA_PATH = '/data/data/com.ragapp/files/gemma.gguf';
export const GEMMA_NAME = 'embeddinggemma-300m-q8';

export type EmbedderOptions = {queryPrefix?: string; docPrefix?: string; nCtx?: number};

/** EmbeddingGemma expects task prefixes; MiniLM needs none. */
export function makeGemmaEmbedder(path: string = GEMMA_PATH): Embedder {
  return new Embedder(path, GEMMA_NAME, {
    queryPrefix: 'task: search result | query: ',
    docPrefix: 'title: none | text: ',
    nCtx: 1024,
  });
}

/** On-device text embedder running a GGUF embedding model through llama.rn (CPU). */
export class Embedder {
  private ctx: LlamaContext | null = null;
  constructor(
    public modelPath = MINILM_PATH,
    public name = MINILM_NAME,
    private opts: EmbedderOptions = {},
  ) {}

  /** Switch to another embedding model (unloads the current one). */
  async configure(modelPath: string, name: string, opts: EmbedderOptions = {}): Promise<void> {
    await this.unload();
    this.modelPath = modelPath;
    this.name = name;
    this.opts = opts;
  }

  get loaded() {
    return this.ctx !== null;
  }

  async load(): Promise<void> {
    if (this.ctx) {
      return;
    }
    this.ctx = await initLlama({
      model: this.modelPath,
      embedding: true,
      pooling_type: 'mean',
      n_ctx: this.opts.nCtx ?? 512,
      n_gpu_layers: 0,
      n_parallel: 1,
      n_threads: 4,
    });
  }

  /** Embed a document passage (stored in the index). */
  async embed(text: string): Promise<Float32Array> {
    return this.run((this.opts.docPrefix ?? '') + text);
  }

  /** Embed a search query (asymmetric models use a different prefix than for documents). */
  async embedQuery(text: string): Promise<Float32Array> {
    return this.run((this.opts.queryPrefix ?? '') + text);
  }

  private async run(text: string): Promise<Float32Array> {
    if (!this.ctx) {
      throw new Error('Embedder not loaded');
    }
    const r = await this.ctx.embedding(text);
    return l2Normalize(r.embedding);
  }

  async unload(): Promise<void> {
    await this.ctx?.release();
    this.ctx = null;
  }
}
