// Comentarios de YouTube vía la Data API v3. La API key solo vive en el servidor.
import { jsonError } from '../responses.js';
import { VIDEO_ID_RE } from '../validation.js';
import { youtubeGet, youtubeError, isValidPageToken, YouTubeApiError } from '../youtube-api.js';

const COMMENTS_PAGE_SIZE = 20;

export async function comments(_request, env, { videoId, order = 'relevance', pageToken }) {
  if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) return jsonError(400, 'Invalid videoId.');
  if (order !== 'relevance' && order !== 'time') return jsonError(400, 'Invalid order.');
  if (!isValidPageToken(pageToken)) return jsonError(400, 'Invalid pageToken.');

  return proxyYouTubeComments(env, 'commentThreads', { videoId, order, pageToken },
    item => toComment(item.id, item.snippet.topLevelComment.snippet, item.snippet.totalReplyCount));
}

export async function replies(_request, env, { parentId, pageToken }) {
  if (typeof parentId !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(parentId)) {
    return jsonError(400, 'Invalid parentId.');
  }
  if (!isValidPageToken(pageToken)) return jsonError(400, 'Invalid pageToken.');

  return proxyYouTubeComments(env, 'comments', { parentId, pageToken }, item => toComment(item.id, item.snippet, 0));
}

function toComment(id, snippet, replyCount) {
  return {
    id,
    author: snippet.authorDisplayName || '',
    authorAvatar: snippet.authorProfileImageUrl || '',
    authorChannelUrl: snippet.authorChannelUrl || '',
    text: snippet.textDisplay || '',
    likeCount: snippet.likeCount || 0,
    publishedAt: snippet.publishedAt || '',
    replyCount: replyCount || 0
  };
}

async function proxyYouTubeComments(env, resource, params, mapItem) {
  if (!env.YOUTUBE_API_KEY) {
    return jsonError(503, 'Comments are not configured on the server (YOUTUBE_API_KEY is missing).');
  }

  try {
    const data = await youtubeGet(env, resource, {
      part: 'snippet',
      maxResults: COMMENTS_PAGE_SIZE,
      // Texto plano: evita recibir HTML de YouTube que habría que sanear.
      textFormat: 'plainText',
      ...params
    });
    return Response.json({
      comments: (data.items ?? []).map(mapItem),
      nextPageToken: data.nextPageToken || null
    });
  } catch (error) {
    if (error instanceof YouTubeApiError && error.reason === 'commentsDisabled') {
      return Response.json({ comments: [], nextPageToken: null, disabled: true });
    }
    return youtubeError(error, 'Could not get the comments from YouTube.', 'Video or comment not found.');
  }
}
