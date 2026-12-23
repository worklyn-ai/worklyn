import { describe, expect, it } from 'vitest';
import { matchModels } from './ai-picker';

describe('searching reported models (D195)', () => {
  const models = ['huggingface/zai-org/GLM-5.3', 'ollama/qwen3:8b', 'qwen/other-model'];
  it('matches every word, a model’s own name before its provider', () => {
    expect(matchModels(models, '')).toHaveLength(3);
    expect(matchModels(models, 'QWEN')).toEqual(['ollama/qwen3:8b', 'qwen/other-model']);
    expect(matchModels(models, 'hugging glm')).toEqual(['huggingface/zai-org/GLM-5.3']);
    expect(matchModels(models, 'nope')).toEqual([]);
    // By the AI's own name for it too (D197).
    expect(matchModels(['opus', 'haiku'], '5.6', { opus: 'Opus 5.6' })).toEqual(['opus']);
  });
});
