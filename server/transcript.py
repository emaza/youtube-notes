"""Prints the transcript of a YouTube video as JSON. Run by routes/transcript.js.

Usage: python transcript.py VIDEO_ID PREFERRED_LANGUAGE

Prints {"language", "languageCode", "segments": [{"start", "text"}]} or {"error": CODE}.
"""
import json
import sys

try:
    from youtube_transcript_api import (
        AgeRestricted,
        IpBlocked,
        NoTranscriptFound,
        RequestBlocked,
        TranscriptsDisabled,
        VideoUnavailable,
        VideoUnplayable,
        YouTubeTranscriptApi,
    )
except ImportError as error:
    print(error, file=sys.stderr)
    print(json.dumps({"error": "not_installed"}))
    sys.exit()

ERRORS = [
    ((TranscriptsDisabled, NoTranscriptFound), "no_transcript"),
    ((RequestBlocked, IpBlocked), "blocked"),
    ((AgeRestricted,), "age_restricted"),
    ((VideoUnavailable, VideoUnplayable), "unavailable"),
]


def choose(transcripts, preferred):
    """The preferred language, or else the spoken one (the one YouTube generates), or else any."""
    available = list(transcripts)
    # Manual transcripts come before generated ones.
    available.sort(key=lambda t: t.is_generated)
    same = [t for t in available if t.language_code.split("-")[0] == preferred]
    generated = [t for t in available if t.is_generated]
    if same:
        return same[0]
    if generated:
        spoken = generated[0].language_code.split("-")[0]
        return next(t for t in available if t.language_code.split("-")[0] == spoken)
    return available[0] if available else None


def get_transcript(video_id, preferred):
    transcript = choose(YouTubeTranscriptApi().list(video_id), preferred)
    if transcript is None:
        return {"error": "no_transcript"}
    segments = [
        {"start": int(snippet.start), "text": " ".join(snippet.text.split())}
        for snippet in transcript.fetch()
    ]
    return {
        "language": transcript.language,
        "languageCode": transcript.language_code,
        "segments": [s for s in segments if s["text"]],
    }


if __name__ == "__main__":
    try:
        result = get_transcript(sys.argv[1], sys.argv[2])
    except Exception as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        code = next((code for types, code in ERRORS if isinstance(error, types)), "failed")
        result = {"error": code}
    print(json.dumps(result))
