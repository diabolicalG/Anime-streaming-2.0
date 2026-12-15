import { useState, useRef, useEffect, useCallback, type FormEvent } from 'react';
import { send, MessageCircle, User, Clock } from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';
import { listComments, createComment, type Comment } from '../../services/api';
import { useIsCompact } from '../../hooks/useIsCompact';

interface CommentSectionProps {
  animeId: number;
  episodeNumber?: number;
}

export function CommentSection({ animeId, episodeNumber }: CommentSectionProps) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuthStore();
  const isCompact = useIsCompact();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const fetchComments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { comments: fetched, total: fetchedTotal } = await listComments(animeId, page, 12);
      setComments(fetched);
      setTotal(fetchedTotal);
    } catch (err) {
      setError('Failed to load comments.');
      console.error('[CommentSection] load failed:', err);
    } finally {
      setLoading(false);
    }
  }, [animeId, page]);

  useEffect(() => {
    fetchComments();
  }, [fetchComments]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!content.trim()) return;
    if (!user) {
      setError('Please sign in to comment.');
      return;
    }
    setPosting(true);
    setError(null);
    try {
      const created = await createComment(animeId, {
        content: content.trim(),
        ...(episodeNumber ? { episodeNumber } : {}),
      });
      setComments((prev) => [created, ...prev]);
      setTotal((prev) => prev + 1);
      setContent('');
      textareaRef.current?.focus();
    } catch (err) {
      setError('Failed to post comment. Try again.');
      console.error('[CommentSection] post failed:', err);
    } finally {
      setPosting(false);
    }
  };

  const handleLoadMore = async () => {
    if (comments.length >= total) return;
    setPage((prev) => prev + 1);
  };

  const relativeTime = (iso: string): string => {
    const d = new Date(iso);
    const now = new Date();
    const seconds = Math.floor((now.getTime() - d.getTime()) / 1000);
    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    return d.toLocaleDateString();
  };

  return (
    <section
      className={`kuro-panel kuro-comments-section${isCompact ? ' kuro-comments-section--compact' : ''}`}
    >
      <div className="kuro-comments-header">
        <div className="kuro-comments-title">
          <MessageCircle size={16} />
          <h3>Comments ({total})</h3>
        </div>
        {total > comments.length && (
          <button
            type="button"
            className="kuro-button kuro-button-secondary"
            onClick={handleLoadMore}
            disabled={comments.length >= total}
          >
            Load more
          </button>
        )}
      </div>

      {loading && comments.length === 0 && (
        <div className="kuro-page-note kuro-comments-loading" style={{ padding: 24, textAlign: 'center' }}>
          Loading comments…
        </div>
      )}

      {error && (
        <div className="kuro-page-note kuro-comments-error" style={{ padding: 16, textAlign: 'center', color: 'var(--kuro-text)' }}>
          {error}
        </div>
      )}

      <div className="kuro-comments-list">
        {comments.map((comment) => (
          <div key={comment.id} className="kuro-comment-item">
            <div className="kuro-comment-header">
              <div className="kuro-comment-avatar">
                {comment.user.avatarUrl ? (
                  <img src={comment.user.avatarUrl} alt="" className="kuro-comment-avatar-img" />
                ) : (
                  <div className="kuro-comment-avatar-fallback">
                    {comment.user.username.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>
              <div className="kuro-comment-meta">
                <span className="kuro-comment-author">{comment.user.username}</span>
                <span className="kuro-comment-time">{relativeTime(comment.createdAt)}</span>
                {comment.episodeNumber && (
                  <span className="kuro-comment-episode">
                    <Clock size={10} /> EP {comment.episodeNumber}
                  </span>
                )}
              </div>
            </div>
            <div className="kuro-comment-body">{comment.content}</div>
          </div>
        ))}
        {comments.length === 0 && !loading && (
          <div className="kuro-comments-empty" style={{ padding: 24, textAlign: 'center', color: 'var(--kuro-muted)' }}>
            No comments yet. Be the first to share your thoughts.
          </div>
        )}
      </div>

      {user && (
        <form className="kuro-comment-form" onSubmit={handleSubmit}>
          <div className="kuro-comment-form-avatar">
            {user.avatarUrl ? (
              <img src={user.avatarUrl} alt="" className="kuro-comment-avatar-img" />
            ) : (
              <div className="kuro-comment-avatar-fallback">
                {user.username.slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>
          <div className="kuro-comment-form-input">
            <textarea
              ref={textareaRef}
              className="kuro-comment-textarea"
              placeholder="Write a comment…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              maxLength={2000}
              rows={3}
              disabled={posting}
            />
            <div className="kuro-comment-form-actions">
              <button
                type="button"
                className="kuro-comment-form-cancel"
                onClick={() => {
                  setContent('');
                  textareaRef.current?.focus();
                }}
                disabled={posting || !content.trim()}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="kuro-button kuro-button-primary kuro-comment-form-submit"
                disabled={posting || !content.trim()}
              >
                {posting ? <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="kuro-spin" style={{ fontSize: 14 }}>⟳</span> Posting…</span> : <span><send size={14} /> Post</span>}
              </button>
            </div>
          </div>
        </form>
      )}

      {!user && (
        <div className="kuro-comments-login-prompt" style={{ padding: 20, textAlign: 'center', color: 'var(--kuro-muted)', fontSize: 13 }}>
          Sign in to join the conversation.
        </div>
      )}
    </section>
  );
}
