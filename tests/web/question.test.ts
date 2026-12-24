import { describe, expect, it } from 'vitest';
import { isQuestion } from '../../src/web/utils/question';

describe('what is typed into search is a question', () => {
  it('in Chinese, by its question words, or a 吗 or 呢 at its end', () => {
    for (const q of ['梯度下降是什么', '为什么学习率不能太大', 'SGD 和 Adam 的区别', '这篇论文用了哪些 dataset', '学习率太大会发散吗', '它和 Adam 有什么不同呢', '解释一下 momentum', '怎么选 learning rate', '如何推导反向传播', '有没有别的正则化方法', '比较 L1 和 L2'])
      expect(isQuestion(q), q).toBe(true);
  });

  it('in English, by the word it begins with', () => {
    for (const q of ['What is gradient descent', 'why does the loss diverge', 'explain backpropagation', 'How to choose the learning rate', 'is the loss convex here', 'Compare SGD and Adam', "what's a saddle point"])
      expect(isQuestion(q), q).toBe(true);
  });

  it('in either, with a question mark', () => {
    for (const q of ['momentum?', '动量法？', 'Adam vs SGD?']) expect(isQuestion(q), q).toBe(true);
  });

  it('not words to look for', () => {
    for (const q of ['', '  ', '?', '梯度下降', 'momentum', 'learning rate', '第 3 页', 'Adam', 'is', 'how', 'what', 'Harris corner', '$\\nabla L$', 'is convex', '吗', '相关工作', '两种不同的方法'])
      expect(isQuestion(q), q).toBe(false);
  });
});
