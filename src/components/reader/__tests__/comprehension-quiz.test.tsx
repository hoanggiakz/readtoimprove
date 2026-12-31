import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

const { mockCount } = vi.hoisted(() => ({ mockCount: vi.fn() }));
vi.mock('@/lib/activity/client', () => ({ countActivity: mockCount }));

import { ComprehensionQuiz } from '@/components/reader/comprehension-quiz';
import type { StoredQuizQuestion } from '@/lib/quiz/plan';

const SENTENCES = [
  { id: 's1', textEn: 'Credit grew 15.5% this year.' },
  { id: 's2', textEn: 'Banks lent more to firms.' },
];
const QUESTIONS: StoredQuizQuestion[] = [
  {
    type: 'main_idea',
    question: 'What is the article mainly about?',
    questionVi: 'Bài báo chủ yếu nói về gì?',
    options: ['Sports', 'Credit growth', 'Weather', 'Music'],
    answer: 1,
    sentenceId: 's1',
    explanationVi: 'Cả bài nói về tăng trưởng tín dụng.',
  },
  {
    type: 'detail',
    question: 'Who lent more?',
    questionVi: 'Ai cho vay nhiều hơn?',
    options: ['Banks', 'Farmers', 'Schools', 'Tourists'],
    answer: 0,
    sentenceId: 's2',
    explanationVi: 'Câu 2 nói các ngân hàng cho vay nhiều hơn.',
  },
];

const item = (n: number) => screen.getAllByRole('listitem')[n];

beforeEach(() => mockCount.mockClear());

describe('ComprehensionQuiz', () => {
  it('shows nothing without questions', () => {
    const { container } = render(<ComprehensionQuiz questions={[]} sentences={SENTENCES} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the answer, explanation and supporting sentence hidden until a choice is made', () => {
    render(<ComprehensionQuiz questions={QUESTIONS} sentences={SENTENCES} />);
    expect(screen.getByRole('heading', { name: 'Kiểm tra đọc hiểu' })).toBeInTheDocument();
    expect(screen.queryByText('Cả bài nói về tăng trưởng tín dụng.')).not.toBeInTheDocument();
    expect(screen.queryByText('Credit grew 15.5% this year.')).not.toBeInTheDocument();
    expect(screen.queryByText('Bài báo chủ yếu nói về gì?')).not.toBeInTheDocument();

    fireEvent.click(within(item(0)).getByRole('button', { name: /Xem câu hỏi tiếng Việt/ }));
    expect(screen.getByText('Bài báo chủ yếu nói về gì?')).toBeInTheDocument();
  });

  it('marks a wrong first choice, names the right one, locks the question and counts it once', () => {
    render(<ComprehensionQuiz questions={QUESTIONS} sentences={SENTENCES} />);
    const sports = within(item(0)).getByRole('button', { name: /Sports/ });
    fireEvent.click(sports);

    expect(within(item(0)).getByText('Chưa đúng. Đáp án là B.')).toBeInTheDocument();
    expect(within(item(0)).getByText('Cả bài nói về tăng trưởng tín dụng.')).toBeInTheDocument();
    expect(within(item(0)).getByText('Credit grew 15.5% this year.')).toBeInTheDocument();
    expect(sports).toHaveAttribute('aria-pressed', 'true');
    expect(within(item(0)).getByRole('button', { name: /Credit growth/ })).toBeDisabled();

    fireEvent.click(within(item(0)).getByRole('button', { name: /Credit growth/ }));
    expect(mockCount.mock.calls).toEqual([['quizAnswers']]);
  });

  it('gives the score once every question is answered, and starts again', () => {
    render(<ComprehensionQuiz questions={QUESTIONS} sentences={SENTENCES} />);
    fireEvent.click(within(item(0)).getByRole('button', { name: /Credit growth/ }));
    expect(screen.getByText('Đã làm 1/2')).toBeInTheDocument();
    expect(within(item(0)).getByText('Chính xác!')).toBeInTheDocument();
    fireEvent.click(within(item(1)).getByRole('button', { name: /Farmers/ }));

    expect(screen.getByRole('status')).toHaveTextContent('Bạn trả lời đúng 1/2 câu.');
    expect(mockCount.mock.calls).toEqual([['quizAnswers'], ['quizCorrect'], ['quizAnswers']]);

    fireEvent.click(screen.getByRole('button', { name: /Làm lại/ }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(within(item(0)).getByRole('button', { name: /Sports/ })).toBeEnabled();
  });

  it('scrolls to the supporting sentence in the article', () => {
    const target = document.createElement('span');
    target.dataset.sentenceId = 's2';
    target.scrollIntoView = vi.fn();
    document.body.appendChild(target);
    render(<ComprehensionQuiz questions={QUESTIONS} sentences={SENTENCES} />);

    fireEvent.click(within(item(1)).getByRole('button', { name: /Banks/ }));
    fireEvent.click(within(item(1)).getByRole('button', { name: 'Xem câu này trong bài' }));

    expect(target.scrollIntoView).toHaveBeenCalled();
    target.remove();
  });
});
