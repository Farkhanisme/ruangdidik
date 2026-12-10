import { describe, expect, it } from 'vitest';
import type { PackagePayload } from '../exams/package.js';
import { gradeAnswers } from './scoring.js';

const questions: PackagePayload['questions'] = [
  {
    id: 'q1',
    position: 1,
    code: null,
    stemText: '<p>1</p>',
    direction: 'ltr',
    groupId: null,
    stimulus: null,
    scoreWeight: 1,
    options: [
      { id: 'a', label: 'A', contentText: '2', contentMediaId: null, isCorrect: true },
      { id: 'b', label: 'B', contentText: '3', contentMediaId: null, isCorrect: false },
    ],
  },
  {
    id: 'q2',
    position: 2,
    code: null,
    stemText: '<p>2</p>',
    direction: 'ltr',
    groupId: null,
    stimulus: null,
    scoreWeight: 2,
    options: [
      { id: 'c', label: 'A', contentText: '4', contentMediaId: null, isCorrect: true },
      { id: 'd', label: 'B', contentText: '5', contentMediaId: null, isCorrect: false },
    ],
  },
];

describe('gradeAnswers', () => {
  it('menghitung skor berbobot dan membulatkan', () => {
    expect(gradeAnswers(questions, [{ questionId: 'q1', selectedOptionId: 'a' }])).toEqual({
      score: 33.33,
      correctCount: 1,
      totalCount: 2,
    });
    expect(
      gradeAnswers(questions, [
        { questionId: 'q1', selectedOptionId: 'a' },
        { questionId: 'q2', selectedOptionId: 'c' },
      ]),
    ).toEqual({ score: 100, correctCount: 2, totalCount: 2 });
  });

  it('kosong atau salah tetap 0', () => {
    expect(gradeAnswers(questions, [])).toEqual({ score: 0, correctCount: 0, totalCount: 2 });
    expect(
      gradeAnswers(questions, [
        { questionId: 'q1', selectedOptionId: 'b' },
        { questionId: 'q2', selectedOptionId: null },
      ]),
    ).toEqual({ score: 0, correctCount: 0, totalCount: 2 });
  });

  it('100 jawaban benar menghasilkan skor 100', () => {
    const many: PackagePayload['questions'] = Array.from({ length: 100 }, (_, index) => ({
      id: `q${index}`,
      position: index + 1,
      code: null,
      stemText: '<p>x</p>',
      direction: 'ltr',
      groupId: null,
      stimulus: null,
      scoreWeight: 1,
      options: [
        { id: `a${index}`, label: 'A', contentText: '1', contentMediaId: null, isCorrect: true },
        { id: `b${index}`, label: 'B', contentText: '2', contentMediaId: null, isCorrect: false },
      ],
    }));
    const answers = many.map((question, index) => ({
      questionId: question.id,
      selectedOptionId: `a${index}`,
    }));

    expect(gradeAnswers(many, answers)).toEqual({ score: 100, correctCount: 100, totalCount: 100 });
  });
});
