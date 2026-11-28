import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './api';

export interface Criterion {
  _id: string;
  title: string;
  maxMarks: number;
  position?: number;
}

export interface CriterionMark {
  criterionId: string;
  title?: string;
  marksGiven: number;
}

export interface Program {
  _id: string;
  name: string;
  status: string;
  language?: string;
  topics?: { _id: string; title: string }[];
  criteria?: Criterion[];
  updatedAt?: string;
  groupId?: Group;
  maxMarks?: number;
  isConversation?: boolean;
  globalPosition?: number | null;
  languagePosition?: number | null;
  stageId?: Stage | string | null;
  stagePosition?: number | null;
  positionCount?: number;
  judgeDisplayOrderMode?: 'default' | 'asc' | 'desc' | 'custom';
  customJudgeDisplayOrder?: string[];
}

export interface Team {
  _id: string;
  name: string;
  totalScore?: number;
  memberCount?: number;
}

export interface Group {
  _id: string;
  name: string;
  memberCount?: number;
}

export interface Participant {
  _id: string;
  name: string;
  chestNumber?: string;
  teamId?: string | Team;
  groupId?: string | Group;
  programs?: Program[];
}

export interface Judge {
  _id: string;
  username: string;
  judgeGroupId?: string;
}

export interface JudgeGroup {
  _id: string;
  name: string;
  programs?: string[] | Program[];
}

export interface Language {
  _id: string;
  name: string;
  position: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface Stage {
  _id: string;
  name: string;
  description?: string;
  status?: string;
  position: number;
  createdAt?: string;
  updatedAt?: string;
}

// --- QUERIES ---

export const usePrograms = () => {
  return useQuery<Program[]>({
    queryKey: ['programs'],
    queryFn: async () => {
      const data = await apiRequest('/programs');
      return data;
    },
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
};

export const useStagePrograms = (stageId: string | null) => {
  return useQuery<Program[]>({
    queryKey: ['programs', { stageId }],
    queryFn: async () => {
      if (!stageId) return [];
      const data = await apiRequest(`/programs?stageId=${stageId}`);
      return Array.isArray(data) ? data : [];
    },
    enabled: Boolean(stageId),
    staleTime: 5 * 60 * 1000,
  });
};

export const useGroups = () => {
  return useQuery<Group[]>({
    queryKey: ['groups'],
    queryFn: async () => {
      const data = await apiRequest('/groups');
      return data;
    },
    staleTime: 5 * 60 * 1000,
  });
};

export const useGroupCount = () => {
  return useQuery<{ total: number }>({
    queryKey: ['groupCount'],
    queryFn: async () => {
      const data = await apiRequest('/groups/count');
      return data;
    },
    staleTime: 5 * 60 * 1000,
  });
};

export const useLanguages = () => {
  return useQuery<Language[]>({
    queryKey: ['languages'],
    queryFn: async () => {
      const data = await apiRequest('/languages');
      return Array.isArray(data) ? data : [];
    },
    staleTime: 5 * 60 * 1000,
  });
};

export const useStages = () => {
  return useQuery<Stage[]>({
    queryKey: ['stages'],
    queryFn: async () => {
      const data = await apiRequest('/stages');
      return Array.isArray(data) ? data : [];
    },
    staleTime: 5 * 60 * 1000,
  });
};

export const useTeams = () => {
  return useQuery<Team[]>({
    queryKey: ['teams'],
    queryFn: async () => {
      const data = await apiRequest('/teams');
      return data.data || data;
    },
    staleTime: 5 * 60 * 1000,
  });
};

export const useParticipants = () => {
  return useQuery({
    queryKey: ['participants'],
    queryFn: async () => {
      const data = await apiRequest('/participants');
      return {
        participants: data.data || data,
        total: data.total ?? (data.data || data).length
      };
    },
    staleTime: 1 * 60 * 1000, // 1 minute since they change more often
  });
};

export const usePaginatedParticipants = (page: number = 1, limit: number = 50, groupId?: string, teamId?: string, search?: string, institutionId?: string) => {
  return useQuery({
    queryKey: ['paginatedParticipants', page, limit, groupId, teamId, search, institutionId],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: page.toString(),
        limit: limit.toString(),
      });
      if (groupId) params.append('groupId', groupId);
      if (teamId) params.append('teamId', teamId);
      if (search) params.append('search', search);
      if (institutionId) params.append('institutionId', institutionId);

      const data = await apiRequest(`/participants?${params.toString()}`);
      return data;
    },
    staleTime: 1 * 60 * 1000,
  });
};

export const useTeamParticipants = (teamId: string | null, page: number = 1, limit: number = 20) => {
  return useQuery({
    queryKey: ['teamParticipants', teamId, page, limit],
    queryFn: async () => {
      if (!teamId) return { participants: [], total: 0, page: 1, pages: 1 };
      const data = await apiRequest(`/teams/${teamId}/participants?page=${page}&limit=${limit}`);
      return data;
    },
    enabled: !!teamId,
    staleTime: 1 * 60 * 1000,
  });
};

export const useGroupParticipants = (groupId: string | null, page: number = 1, limit: number = 20) => {
  return useQuery({
    queryKey: ['groupParticipants', groupId, page, limit],
    queryFn: async () => {
      if (!groupId) return { participants: [], total: 0, page: 1, pages: 1 };
      const data = await apiRequest(`/groups/${groupId}/participants?page=${page}&limit=${limit}`);
      return data;
    },
    enabled: !!groupId,
    staleTime: 1 * 60 * 1000,
  });
};

export const useProgramParticipants = (programId: string | null) => {
  return useQuery({
    queryKey: ['programParticipants', programId],
    queryFn: async () => {
      if (!programId) return [];
      const data = await apiRequest(`/programs/${programId}/participants`);
      return Array.isArray(data) ? data : [];
    },
    enabled: !!programId,
    staleTime: 1 * 60 * 1000,
  });
};

export const useJudges = () => {
  return useQuery<Judge[]>({
    queryKey: ['judges'],
    queryFn: async () => {
      const data = await apiRequest('/judges');
      return Array.isArray(data) ? data : [];
    },
    staleTime: 5 * 60 * 1000,
  });
};

export const useJudgeGroups = () => {
  return useQuery<JudgeGroup[]>({
    queryKey: ['judgeGroups'],
    queryFn: async () => {
      const data = await apiRequest('/judgeGroups');
      return data.data || (Array.isArray(data) ? data : []);
    },
    staleTime: 5 * 60 * 1000,
  });
};

export const useMarks = (programId: string | null) => {
  return useQuery({
    queryKey: ['marks', programId],
    queryFn: async () => {
      if (!programId) return { marks: [], assignedJudges: [] };
      const data = await apiRequest(`/marks/${programId}`);
      return data;
    },
    enabled: !!programId,
    staleTime: 1 * 60 * 1000, // fairly short, but we will have a manual refresh that ignores this
  });
};

export const useConversationPairs = (programId: string | null, isConversation: boolean) => {
  return useQuery({
    queryKey: ['conversationPairs', programId],
    queryFn: async () => {
      if (!programId || !isConversation) return [];
      const data = await apiRequest(`/conversation-pairs/by-program/${programId}`);
      return data || [];
    },
    enabled: !!programId && !!isConversation,
    staleTime: 5 * 60 * 1000,
  });
};

export const useSettings = () => {
  return useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const data = await apiRequest('/settings');
      return data || { firstPlacePoints: 5, secondPlacePoints: 3, thirdPlacePoints: 1 };
    },
    staleTime: 60 * 60 * 1000, // 1 hour
  });
};

export const useExportData = () => {
  return useQuery({
    queryKey: ['exportData'],
    queryFn: async () => {
      const data = await apiRequest('/marks/export-data');
      return data;
    },
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
};

export const useIndividualRankings = (groupId: string, page: number, limit: number, search: string) => {
  return useQuery({
    queryKey: ['individualRankings', { groupId, page, limit, search }],
    queryFn: async () => {
      const queryParams = new URLSearchParams({
        page: page.toString(),
        limit: limit.toString(),
        groupId: groupId,
        search: search
      }).toString();
      const data = await apiRequest(`/rankings/individual?${queryParams}`);
      return data;
    },
    staleTime: 60 * 1000, // 1 minute
  });
};

export const useParticipantResults = (participantId: string | null) => {
  return useQuery({
    queryKey: ['participantResults', participantId],
    queryFn: async () => {
      if (!participantId) return null;
      const data = await apiRequest(`/rankings/individual/${participantId}/results`);
      return data;
    },
    enabled: !!participantId,
    staleTime: 2 * 60 * 1000,
  });
};

// --- REVIEW MARKS HOOKS ---

export const useReviewPrograms = () => {
  return useQuery<any[]>({
    queryKey: ['reviewPrograms'],
    queryFn: async () => {
      const data = await apiRequest('/marks/review/programs');
      return data;
    },
    staleTime: 2 * 60 * 1000, // 2 minutes
  });
};

export interface ReviewProgramMarksResponse {
  marks: any[];
  results?: any[];
  assignedJudges: any[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  approvedMarksCount?: number;
  resultsCount?: number;
}

export const useReviewProgramMarks = (
  programId: string | null,
  page: number = 1,
  limit: number = 50,
  search: string = ''
) => {
  return useQuery<ReviewProgramMarksResponse>({
    queryKey: ['reviewProgramMarks', programId, page, limit, search],
    queryFn: async () => {
      if (!programId) {
        return { marks: [], assignedJudges: [], total: 0, page: 1, limit: 50, totalPages: 0, approvedMarksCount: 0, resultsCount: 0 };
      }
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        ...(search ? { search } : {}),
      });
      const data = await apiRequest(`/marks/review/program/${programId}?${params}`);
      return data;
    },
    enabled: !!programId,
    staleTime: 1 * 60 * 1000, // 1 minute — allows cache reuse when switching pages/tabs
  });
};

// --- MUTATIONS ---
// (We will add custom mutation hooks here if needed, or inline them in components. 
// For now, exposing a simple invalidation hook is useful)

export const useUpdateDisplayOrder = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      programId,
      judgeDisplayOrderMode,
      customJudgeDisplayOrder,
    }: {
      programId: string;
      judgeDisplayOrderMode: 'default' | 'asc' | 'desc' | 'custom';
      customJudgeDisplayOrder: string[];
    }) => {
      return apiRequest(`/programs/${programId}/display-order`, 'PATCH', {
        judgeDisplayOrderMode,
        customJudgeDisplayOrder,
      });
    },
    onSuccess: (_data, variables) => {
      // Invalidate programs list (so judgeDisplayOrderMode reflects in program cards)
      queryClient.invalidateQueries({ queryKey: ['programs'] });
      // Invalidate the sorted participant and pair lists so Admin + Judge see fresh order
      queryClient.invalidateQueries({ queryKey: ['programParticipants', variables.programId] });
      queryClient.invalidateQueries({ queryKey: ['conversationPairs', variables.programId] });
    },
  });
};

export const useInvalidate = () => {
  const queryClient = useQueryClient();
  return {
    invalidatePrograms: () => queryClient.invalidateQueries({ queryKey: ['programs'] }),
    invalidateLanguages: () => queryClient.invalidateQueries({ queryKey: ['languages'] }),
    invalidateStages: () => queryClient.invalidateQueries({ queryKey: ['stages'] }),
    invalidateGroups: () => {
      queryClient.invalidateQueries({ queryKey: ['groups'] });
      queryClient.invalidateQueries({ queryKey: ['groupCount'] });
    },
    invalidateTeams: () => queryClient.invalidateQueries({ queryKey: ['teams'] }),
    invalidateParticipants: () => {
      queryClient.invalidateQueries({ queryKey: ['participants'] });
      queryClient.invalidateQueries({ queryKey: ['paginatedParticipants'] });
    },
    invalidateJudges: () => queryClient.invalidateQueries({ queryKey: ['judges'] }),
    invalidateJudgeGroups: () => queryClient.invalidateQueries({ queryKey: ['judgeGroups'] }),
    invalidateMarks: (programId: string) => queryClient.invalidateQueries({ queryKey: ['marks', programId] }),
    invalidateTeamParticipants: (teamId: string) => queryClient.invalidateQueries({ queryKey: ['teamParticipants', teamId] }),
    invalidateGroupParticipants: (groupId: string) => queryClient.invalidateQueries({ queryKey: ['groupParticipants', groupId] }),
    invalidateProgramParticipants: (programId: string) => queryClient.invalidateQueries({ queryKey: ['programParticipants', programId] }),
    invalidateConversationPairs: (programId: string) => queryClient.invalidateQueries({ queryKey: ['conversationPairs', programId] }),
    // Review Marks targeted invalidation
    invalidateReviewPrograms: () => queryClient.invalidateQueries({ queryKey: ['reviewPrograms'] }),
    invalidateReviewProgramMarks: (programId: string) =>
      queryClient.invalidateQueries({ queryKey: ['reviewProgramMarks', programId] }),
    invalidateIndividualRankings: () => {
      queryClient.invalidateQueries({ queryKey: ['individualRankings'] });
      queryClient.invalidateQueries({ queryKey: ['participantResults'] });
    },
    invalidateChestRanges: () => {
      queryClient.invalidateQueries({ queryKey: ['chestRanges'] });
      queryClient.invalidateQueries({ queryKey: ['nextChestNumber'] });
    },
    invalidateInstitutionApplications: () => {
      queryClient.invalidateQueries({ queryKey: ['institutionApplications'] });
    },
    invalidateInstitutions: () => {
      queryClient.invalidateQueries({ queryKey: ['institutions'] });
    },
    invalidateSettings: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
    }
  };
};

// --- CHEST NUMBER RANGES HOOKS ---

export const useChestRanges = () => {
  return useQuery<any[]>({
    queryKey: ['chestRanges'],
    queryFn: async () => {
      const res = await apiRequest('/chest-ranges');
      return res?.data || [];
    },
    staleTime: 30 * 1000,
  });
};

export const useGroupNextChestNumber = (groupId: string | null) => {
  return useQuery<any>({
    queryKey: ['nextChestNumber', groupId],
    queryFn: async () => {
      if (!groupId) return null;
      const res = await apiRequest(`/chest-ranges/group/${groupId}/next`);
      return res?.data || null;
    },
    enabled: !!groupId,
  });
};

// --- INSTITUTION MANAGEMENT HOOKS ---

export const useInstitutionApplications = (
  status: string = 'all',
  search: string = '',
  page: number = 1,
  limit: number = 20
) => {
  return useQuery<{
    data: any[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
    counts: { all: number; pending: number; approved: number; rejected: number };
  }>({
    queryKey: ['institutionApplications', status, search, page, limit],
    queryFn: async () => {
      const params = new URLSearchParams({
        status,
        page: String(page),
        limit: String(limit),
        ...(search ? { search } : {}),
      });
      const res = await apiRequest(`/institutions/applications?${params.toString()}`);
      return (
        res || {
          data: [],
          pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
          counts: { all: 0, pending: 0, approved: 0, rejected: 0 },
        }
      );
    },
    staleTime: 15 * 1000,
  });
};

export const useInstitutions = (
  search: string = '',
  page: number = 1,
  limit: number = 50
) => {
  return useQuery<{
    data: any[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>({
    queryKey: ['institutions', search, page, limit],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        ...(search ? { search } : {}),
      });
      const res = await apiRequest(`/institutions?${params.toString()}`);
      return (
        res || {
          data: [],
          pagination: { page: 1, limit: 50, total: 0, totalPages: 1 },
        }
      );
    },
    staleTime: 30 * 1000,
  });
};
