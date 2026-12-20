import axios from 'axios';

const ANILIST_API_URL = 'https://graphql.anilist.co';

/**
 * Helper to make requests to the AniList GraphQL API.
 */
async function makeRequest(query, variables = {}, token = null) {
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const response = await axios.post(ANILIST_API_URL, {
      query,
      variables
    }, { headers });

    if (response.data.errors) {
      throw new Error(response.data.errors[0].message || 'AniList API Error');
    }
    return response.data.data;
  } catch (error) {
    console.error('AniList API request failed:', error);
    throw error;
  }
}

/**
 * Fetch the authenticated user's AniList profile info.
 */
export async function fetchViewer(token) {
  const query = `
    query {
      Viewer {
        id
        name
        avatar {
          large
          medium
        }
      }
    }
  `;
  const data = await makeRequest(query, {}, token);
  return data.Viewer;
}

/**
 * Post a user status/text activity update.
 */
export async function saveTextActivity(token, text) {
  const mutation = `
    mutation ($text: String) {
      SaveTextActivity (text: $text) {
        id
        text
        createdAt
      }
    }
  `;
  const data = await makeRequest(mutation, { text }, token);
  return data.SaveTextActivity;
}

/**
 * Fetch threads in the media category.
 */
export async function fetchAnimeThreads(mediaId) {
  const query = `
    query ($mediaId: Int) {
      Page(page: 1, perPage: 25) {
        threads(mediaCategoryId: $mediaId) {
          id
          title
          replyCount
          viewCount
          createdAt
          user {
            id
            name
            avatar {
              medium
            }
          }
        }
      }
    }
  `;
  const data = await makeRequest(query, { mediaId: parseInt(mediaId) });
  return data.Page.threads;
}

/**
 * Fetch a page of comments (including nested childComments) for a specific thread.
 */
export async function fetchThreadCommentsPage(threadId, page = 1, token = null) {
  const query = `
    query ($threadId: Int, $page: Int) {
      Page(page: $page, perPage: 30) {
        pageInfo {
          total
          currentPage
          lastPage
          hasNextPage
        }
        threadComments(threadId: $threadId) {
          id
          comment(asHtml: true)
          createdAt
          updatedAt
          likeCount
          isLiked
          childComments
          user {
            id
            name
            avatar {
              medium
            }
          }
        }
      }
    }
  `;
  const data = await makeRequest(query, { threadId: parseInt(threadId), page }, token);
  return {
    comments: data.Page.threadComments || [],
    pageInfo: data.Page.pageInfo || { hasNextPage: false },
  };
}

/**
 * Fetch comments for a specific thread.
 */
export async function fetchThreadComments(threadId, page = 1, token = null) {
  const res = await fetchThreadCommentsPage(threadId, page, token);
  return res.comments;
}

/**
 * Toggle like on an AniList thread comment.
 */
export async function toggleThreadCommentLike(token, commentId) {
  const mutation = `
    mutation ($id: Int) {
      ToggleLikeV2(id: $id, type: THREAD_COMMENT) {
        ... on ThreadComment {
          id
          likeCount
          isLiked
        }
      }
    }
  `;
  const data = await makeRequest(mutation, { id: parseInt(commentId) }, token);
  return data.ToggleLikeV2;
}

/**
 * Post a comment reply on a thread.
 */
export async function saveThreadComment(token, threadId, comment, parentCommentId = null) {
  const mutation = `
    mutation ($threadId: Int, $comment: String, $parentCommentId: Int) {
      SaveThreadComment(threadId: $threadId, comment: $comment, parentCommentId: $parentCommentId) {
        id
        comment
        createdAt
        user {
          id
          name
          avatar {
            medium
          }
        }
      }
    }
  `;
  const variables = { threadId: parseInt(threadId), comment };
  if (parentCommentId) {
    variables.parentCommentId = parseInt(parentCommentId);
  }
  const data = await makeRequest(mutation, variables, token);
  return data.SaveThreadComment;
}

/**
 * Create a new thread for the media category or general forum categories.
 */
export async function saveThread(token, title, body, mediaId = null, categoryIds = null) {
  const mutation = `
    mutation ($title: String, $body: String, $categories: [Int], $mediaCategories: [Int]) {
      SaveThread(title: $title, body: $body, categories: $categories, mediaCategories: $mediaCategories) {
        id
        title
        body(asHtml: false)
        replyCount
        viewCount
        likeCount
        isLiked
        isLocked
        createdAt
        repliedAt
        user {
          id
          name
          avatar {
            large
            medium
          }
        }
        categories {
          id
          name
        }
        mediaCategories {
          id
          title {
            romaji
            english
            userPreferred
          }
          coverImage {
            large
            medium
          }
        }
      }
    }
  `;
  const variables = { title, body };
  if (Array.isArray(categoryIds) && categoryIds.length > 0) {
    variables.categories = categoryIds.map((c) => parseInt(c, 10)).filter((c) => c > 0);
  }
  if (mediaId !== null && mediaId !== undefined && Number(mediaId) > 0) {
    variables.mediaCategories = [parseInt(mediaId, 10)];
  }
  const data = await makeRequest(mutation, variables, token);
  return data.SaveThread;
}

const COMMUNITY_THREAD_SORT_MAP = {
  latest: ['CREATED_AT_DESC'],
  hot: ['REPLIED_AT_DESC'],
  top: ['LIKES_DESC', 'REPLIES_DESC'],
};

/**
 * Fetch global community forum threads from AniList GraphQL.
 */
export async function fetchCommunityThreads({
  page = 1,
  perPage = 30,
  sort = 'hot',
  categoryId = null,
  token = null,
} = {}) {
  const sortEnum = COMMUNITY_THREAD_SORT_MAP[sort] || COMMUNITY_THREAD_SORT_MAP.hot;
  const query = `
    query ($page: Int, $perPage: Int, $sort: [ThreadSort], $categoryId: Int) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          total
          currentPage
          lastPage
          hasNextPage
        }
        threads(sort: $sort, categoryId: $categoryId) {
          id
          title
          body(asHtml: false)
          replyCount
          viewCount
          likeCount
          isLiked
          isLocked
          createdAt
          repliedAt
          user {
            id
            name
            avatar {
              large
              medium
            }
          }
          categories {
            id
            name
          }
          mediaCategories {
            id
            title {
              romaji
              english
              userPreferred
            }
            coverImage {
              large
              medium
            }
          }
        }
      }
    }
  `;
  const variables = { page: parseInt(page, 10) || 1, perPage: parseInt(perPage, 10) || 30, sort: sortEnum };
  if (categoryId && Number(categoryId) > 0) {
    variables.categoryId = parseInt(categoryId, 10);
  }
  const data = await makeRequest(query, variables, token);
  return {
    threads: data?.Page?.threads || [],
    hasMore: Boolean(data?.Page?.pageInfo?.hasNextPage),
  };
}

/**
 * Toggle like/upvote on an AniList forum thread.
 */
export async function toggleThreadLike(token, threadId) {
  const mutation = `
    mutation ($id: Int) {
      ToggleLikeV2(id: $id, type: THREAD) {
        ... on Thread {
          id
          likeCount
          isLiked
        }
      }
    }
  `;
  const data = await makeRequest(mutation, { id: parseInt(threadId, 10) }, token);
  return data.ToggleLikeV2;
}

/**
 * Create a new community forum thread on AniList.
 */
export async function createCommunityThread(token, { title, body, categoryIds = [1], mediaIds = [] }) {
  const mediaId = Array.isArray(mediaIds) && mediaIds.length > 0 ? mediaIds[0] : null;
  const cats = Array.isArray(categoryIds) && categoryIds.length > 0 ? categoryIds : [1];
  return saveThread(token, title, body, mediaId, cats);
}

/**
 * Fetch a top comment and total thread comment count for the preview.
 */
export async function fetchAniListCommentsPreview(mediaId, epNum = null) {
  try {
    const threads = await fetchAnimeThreads(mediaId);
    let targetThreads = threads;

    if (epNum) {
      const epMatches = threads.filter(t =>
        t.title.toLowerCase().includes(`episode ${epNum}`) ||
        t.title.toLowerCase().includes(`ep ${epNum}`) ||
        t.title.toLowerCase().includes(`ep. ${epNum}`) ||
        t.title.toLowerCase().includes(`ep${epNum}`)
      );
      if (epMatches.length > 0) {
        targetThreads = epMatches;
      }
    }

    let totalComments = 0;
    targetThreads.forEach(t => {
      totalComments += (t.replyCount || 0);
    });

    let topComment = null;
    const sorted = targetThreads.sort((a, b) => (b.replyCount || 0) - (a.replyCount || 0));
    const bestThread = sorted.length > 0 ? sorted[0] : null;

    if (bestThread && bestThread.replyCount > 0) {
      const comments = await fetchThreadComments(bestThread.id);
      if (comments && comments.length > 0) {
        const last = comments[comments.length - 1];
        topComment = {
          id: String(last.id),
          displayName: last.user?.name || 'AniList User',
          photoURL: last.user?.avatar?.medium || '',
          text: last.comment?.replace(/<[^>]*>?/gm, '') || '',
          isAniList: true
        };
      }
    }

    if (!topComment && bestThread) {
      topComment = {
        id: String(bestThread.id),
        displayName: bestThread.user?.name || 'AniList User',
        photoURL: bestThread.user?.avatar?.medium || '',
        text: bestThread.title,
        isAniList: true
      };
    }
    return { totalComments, topComment };
  } catch (e) {
    return { totalComments: 0, topComment: null };
  }
}
