import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';

export interface ReactionState {
  likes: number;
  dislikes: number;
  mine: 'LIKE' | 'DISLIKE' | null;
}

export function useEpisodeReactions(animeId: number, episode: number) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['reactions', animeId, episode],
    queryFn: async () => {
      const { data } = await api.get<{ success: boolean; data: ReactionState }>(
        '/api/user/reactions',
        { params: { animeId, episode } },
      );
      return data.data;
    },
    enabled: animeId > 0 && episode > 0,
    retry: 1,
    staleTime: 30 * 1000,
  });

  const mutation = useMutation({
    mutationFn: async (type: 'LIKE' | 'DISLIKE' | null) => {
      const { data } = await api.post<{ success: boolean; data: ReactionState }>(
        '/api/user/reactions',
        { animeId, episode, type },
      );
      return data.data;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['reactions', animeId, episode], updated);
    },
  });

  return { reactions: query, setReaction: mutation };
}
