import {isEmbeddingModel, isSpeechModel, modelKind, setChosenKinds} from '../src/models/names';

afterEach(() => setChosenKinds({}));

it('guesses the kind from the file name', () => {
  expect(modelKind('Qwen3.5-2B-Q4_K_M.gguf')).toBe('chat');
  expect(modelKind('embeddinggemma-300m-q8.gguf')).toBe('search');
  expect(modelKind('ggml-base.en-q5_1.bin')).toBe('voice');
});
it('lets the section the file was added from override the guess', () => {
  setChosenKinds({'my-model.gguf': 'search', 'qwen-embed-chat.gguf': 'chat'});
  expect(isEmbeddingModel('my-model.gguf')).toBe(true);
  expect(isEmbeddingModel('qwen-embed-chat.gguf')).toBe(false);
  expect(isSpeechModel('my-model.gguf')).toBe(false);
});
