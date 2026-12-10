import type { PackagePayload } from '../exams/package.js';

export interface SubmittedAnswer {
  questionId: string;
  selectedOptionId: string | null;
}

export interface ScoreResult {
  score: number;
  correctCount: number;
  totalCount: number;
}

/** Skor 0–100 berbobot; hanya opsi yang ditandai benar di paket yang dihitung. */
export function gradeAnswers(
  questions: PackagePayload['questions'],
  answers: SubmittedAnswer[],
): ScoreResult {
  const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));
  let totalWeight = 0;
  let earnedWeight = 0;
  let correctCount = 0;

  for (const question of questions) {
    totalWeight += question.scoreWeight;
    const answer = byQuestion.get(question.id);
    if (!answer?.selectedOptionId) continue;
    const option = question.options.find((item) => item.id === answer.selectedOptionId);
    if (option?.isCorrect) {
      earnedWeight += question.scoreWeight;
      correctCount += 1;
    }
  }

  const score = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 10000) / 100 : 0;
  return { score, correctCount, totalCount: questions.length };
}
