import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Zap, Brain } from 'lucide-react';
import { api } from '../services/api';

interface TriviaQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  animeId: number;
  animeImage: string;
  difficulty: string;
}

export default function TriviaPage() {
  const [questions, setQuestions] = useState<TriviaQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [showAnswer, setShowAnswer] = useState(false);
  const [score, setScore] = useState(0);
  const [quizComplete, setQuizComplete] = useState(false);

  const mutation = useMutation({
    mutationFn: async ({ count, difficulty }: { count: number; difficulty: string }) => {
      const { data } = await api.get('/anime/trivia', {
        params: { count, difficulty },
      });
      return data.data as TriviaQuestion[];
    },
    onSuccess: (data) => {
      setQuestions(data);
      setCurrentIndex(0);
      setSelectedAnswer(null);
      setShowAnswer(false);
      setQuizComplete(false);
    },
  });

  const startQuiz = () => {
    setScore(0);
    mutation.mutate({ count: 10, difficulty: 'medium' });
  };

  const handleAnswer = (optionIndex: number) => {
    const q = questions[currentIndex];
    if (!q || showAnswer) return;
    setSelectedAnswer(optionIndex);
    setShowAnswer(true);
    if (optionIndex === q.correctIndex) {
      setScore((s) => s + 1);
    }
  };

  const nextQuestion = () => {
    setSelectedAnswer(null);
    setShowAnswer(false);
    setCurrentIndex((i) => {
      if (i + 1 >= questions.length) {
        setQuizComplete(true);
        return i;
      }
      return i + 1;
    });
  };

  const restart = () => {
    setScore(0);
    setCurrentIndex(0);
    setSelectedAnswer(null);
    setShowAnswer(false);
    setQuizComplete(false);
    mutation.mutate({ count: 10, difficulty: 'medium' });
  };

  const currentQuestion = questions[currentIndex];

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">ANIME TRIVIA</div>
        <h1 className="kuro-page-title">Anime Trivia Challenge</h1>
        <p className="kuro-page-copy">
          Test your anime knowledge. Answer questions about studios, years, and genres.
        </p>
      </div>

      {mutation.isPending && !quizComplete && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}>
          <div className="kuro-panel" style={{ padding: 32, textAlign: 'center' }}>
            Loading questions…
          </div>
        </div>
      )}

      {!mutation.isPending && questions.length === 0 && !quizComplete && (
        <div className="kuro-panel" style={{ padding: 40, textAlign: 'center' }}>
          <Brain size={48} style={{ opacity: 0.3, marginBottom: 12 }} />
          <p className="kuro-page-copy">Start the quiz to begin!</p>
          <button
            type="button"
            className="kuro-button kuro-button-primary"
            onClick={startQuiz}
          >
            Start Quiz
          </button>
        </div>
      )}

      {quizComplete && questions.length > 0 && (
        <div className="kuro-panel" style={{ padding: 40, textAlign: 'center' }}>
          <Zap size={48} style={{ color: '#f59e0b', marginBottom: 16 }} />
          <h2 className="kuro-page-title">Quiz Complete!</h2>
          <div style={{ fontSize: 32, fontWeight: 700, marginBottom: 8 }}>
            {score}/{questions.length}
          </div>
          <p className="kuro-page-copy">
            {score >= 8
              ? 'Excellent! You\'re an anime expert.'
              : score >= 5
              ? 'Not bad! Keep watching.'
              : 'Time for a rewatch marathon.'}
          </p>
          <button type="button" className="kuro-button kuro-button-primary" onClick={restart}>
            Try Again
          </button>
        </div>
      )}

      {!quizComplete && questions.length > 0 && (
        <div className="kuro-panel" style={{ padding: 24, maxWidth: 700, margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>
              Question {currentIndex + 1} of {questions.length}
            </div>
            <div style={{ fontSize: 12, opacity: 0.7 }}>
              Score: {score}
            </div>
          </div>

          <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 16 }}>
            {currentQuestion.question}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {currentQuestion.options.map((option, i) => {
              const isSelected = selectedAnswer === i;
              const isCorrect = showAnswer && i === currentQuestion.correctIndex;
              const isWrong = showAnswer && selectedAnswer === i && i !== currentQuestion.correctIndex;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => handleAnswer(i)}
                  disabled={showAnswer}
                  className={`kuro-button kuro-button-outline ${isSelected || isCorrect || isWrong ? 'is-active' : ''}`}
                  style={{
                    textAlign: 'left',
                    background: isCorrect
                      ? 'rgba(34,197,94,0.2)'
                      : isWrong
                      ? 'rgba(239,68,68,0.2)'
                      : isSelected
                      ? 'rgba(99,102,241,0.15)'
                      : 'transparent',
                    borderColor: isCorrect
                      ? '#22c55e'
                      : isWrong
                      ? '#ef4444'
                      : isSelected
                      ? '#6366f1'
                      : 'var(--kuro-border)',
                    color: isCorrect || isWrong || isSelected ? 'inherit' : 'var(--kuro-text-secondary)',
                  }}
                >
                  {option}
                  {showAnswer && i === currentQuestion.correctIndex && (
                    <span style={{ marginLeft: 'auto', fontWeight: 700 }}>Correct</span>
                  )}
                </button>
              );
            })}
          </div>

          {showAnswer && currentQuestion && (
            <div style={{ marginTop: 12, fontSize: 12, opacity: 0.8 }}>
              {selectedAnswer === currentQuestion.correctIndex
                ? 'Correct!'
                : `Incorrect. The answer was: ${currentQuestion.options[currentQuestion.correctIndex]}`}
            </div>
          )}

          <div style={{ marginTop: 20, display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button
              type="button"
              disabled={showAnswer || !currentQuestion}
              className="kuro-button kuro-button-primary"
              onClick={nextQuestion}
            >
              {showAnswer ? 'Next Question' : 'Select Answer'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
