<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

/**
 * Turns recognized speech with times into the Markdown of a transcript.
 *
 * The result has to look like what the Text editor stores for a live
 * transcript (see src/composables/useTextEditor.js and src/utils/sections.js).
 */
class TranscriptWriter {
    private const NEW_SECTION_AFTER_SECONDS = 5;
    private const MIN_WORDS = 3;
    private const SENTENCE_GAP_SECONDS = 1.5;
    /** Live recognition reports words a little late */
    private const LIVE_DELAY_SECONDS = 2;
    /** Nobody speaks this fast; about 3 are normal */
    private const IMPOSSIBLE_WORDS_PER_SECOND = 8;
    private const FLEETING_SECONDS = 3;
    private const FLEETING_SHARE = 0.02;
    private const MIN_MISSING_WORDS = 4;
    /** Live text has no sentences to break at; a longer block is hard to read */
    private const PARAGRAPH_LENGTH = 600;
    private const HEADING = '/^.*\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\).*$/m';

    /**
     * @param string $subtitles SRT or WebVTT
     * @return list<array{start: float, end: float, text: string, speaker: ?string}>
     */
    public function parseSubtitles(string $subtitles): array {
        $time = '(?:(\d+):)?(\d\d):(\d\d)[.,](\d{1,3})';
        $segments = [];
        foreach (preg_split('/\R\s*\R/', $subtitles) ?: [] as $block) {
            if (!preg_match("/^\\s*$time\\s*-->\\s*$time.*$/m", $block, $match, PREG_OFFSET_CAPTURE)) {
                continue;
            }
            $seconds = fn (int $i): float => (int)$match[$i][0] * 3600 + (int)$match[$i + 1][0] * 60
                + (int)$match[$i + 2][0] + (float)('0.' . $match[$i + 3][0]);
            $text = substr($block, $match[0][1] + strlen($match[0][0]));
            // Subtitles have no field for the voice, so some servers write it into the text
            $speaker = null;
            if (preg_match('/^\s*(?:\[(SPEAKER[ _]?\d+)\]:?|<v(?:\.[^\s>]*)?\s+([^>]+)>)\s*/i', $text, $voice)) {
                $speaker = $voice[2] ?? $voice[1];
                $text = str_replace('</v>', '', substr($text, strlen($voice[0])));
            }
            $segments[] = ['start' => $seconds(1), 'end' => $seconds(5), 'text' => $text, 'speaker' => $speaker];
        }
        return $this->clean($segments);
    }

    /**
     * @param array<string, mixed> $response Answer of an OpenAI-compatible server
     * @return list<array{start: float, end: float, text: string, speaker: ?string}>|null null if it has no times
     */
    public function parseResponse(array $response): ?array {
        if (!is_array($response['segments'] ?? null)) {
            return null;
        }
        if (is_array($response['words'] ?? null) && ($sentences = $this->sentences($response['words'], $response['segments'])) !== []) {
            return $this->clean($sentences);
        }
        $segments = [];
        foreach ($response['segments'] as $segment) {
            if (!is_array($segment) || !is_numeric($segment['start'] ?? null) || !is_numeric($segment['end'] ?? null)) {
                return null;
            }
            $speaker = $segment['speaker'] ?? null;
            $segments[] = [
                'start' => (float)$segment['start'],
                'end' => (float)$segment['end'],
                'text' => (string)($segment['text'] ?? ''),
                'speaker' => is_scalar($speaker) ? (string)$speaker : null,
            ];
        }
        return $this->clean($segments);
    }

    /**
     * Some servers return a minute of speech as one segment, with several
     * people in it. Sentences from the single words are short enough.
     *
     * @param array $segments Some servers name the voice only here
     */
    private function sentences(array $words, array $segments): array {
        $sentences = [];
        $isOpen = false;
        foreach ($words as $word) {
            if (!is_array($word) || !is_string($word['word'] ?? null) || !is_numeric($word['start'] ?? null) || !is_numeric($word['end'] ?? null)) {
                return [];
            }
            $speaker = $this->voiceOf($word, $segments);
            $last = array_key_last($sentences);
            // "Spoiler-Alarm" comes as "Spoiler" and "-Alarm", sometimes with a wrong gap in between
            $isSameWord = $isOpen && preg_match('/^-[\p{L}\d]/u', trim($word['word']));
            if ($isSameWord || ($isOpen && $speaker === $sentences[$last]['speaker'] && $word['start'] - $sentences[$last]['end'] < self::SENTENCE_GAP_SECONDS)) {
                $separator = $isSameWord ? '' : ' ';
                $sentences[$last]['text'] .= $separator . trim($word['word']);
                $sentences[$last]['end'] = (float)$word['end'];
            } else {
                $sentences[] = ['start' => (float)$word['start'], 'end' => (float)$word['end'], 'text' => trim($word['word']), 'speaker' => $speaker];
            }
            $isOpen = !preg_match('/[.!?…]["”“»«]?$/u', trim($word['word']));
        }
        return $sentences;
    }

    private function voiceOf(array $word, array $segments): ?string {
        $speaker = $word['speaker'] ?? null;
        $middle = ($word['start'] + $word['end']) / 2;
        foreach ($speaker === null ? $segments : [] as $segment) {
            if (is_array($segment) && ($segment['start'] ?? INF) <= $middle && $middle <= ($segment['end'] ?? 0)) {
                $speaker = $segment['speaker'] ?? null;
                break;
            }
        }
        return is_scalar($speaker) ? (string)$speaker : null;
    }

    private function clean(array $segments): array {
        $cleaned = [];
        foreach ($segments as $segment) {
            $text = preg_replace('/[\p{C}\s]+/u', ' ', mb_scrub($segment['text'], 'UTF-8')) ?? '';
            $segment['text'] = trim($text);
            // Whisper sometimes repeats the last sentence within a moment
            $isEcho = $cleaned !== [] && end($cleaned)['text'] === $segment['text']
                && substr_count($segment['text'], ' ') + 1 > ($segment['end'] - $segment['start']) * self::IMPOSSIBLE_WORDS_PER_SECOND;
            if ($segment['text'] !== '' && !$isEcho) {
                $cleaned[] = $segment;
            }
        }
        return $cleaned;
    }

    /**
     * Speech servers sometimes skip whole sentences. Keep the live text where
     * the new text has nothing, so that improving never loses anything.
     *
     * @param list<array{start: float, end: float, text: string, speaker: ?string}> $segments
     * @param list<array{start: float, end: float, text: string}> $live What was recognized while recording
     */
    public function fillGaps(array $segments, array $live): array {
        $missing = [];
        foreach ($live as $piece) {
            $covered = 0.0;
            foreach ($segments as $segment) {
                $from = max($piece['start'] - self::LIVE_DELAY_SECONDS, $segment['start']);
                $covered += max(0, min($piece['end'], $segment['end']) - $from);
            }
            $length = $piece['end'] - $piece['start'] + self::LIVE_DELAY_SECONDS;
            $words = count(preg_split('/\s+/', trim($piece['text']), flags: PREG_SPLIT_NO_EMPTY) ?: []);
            if ($words >= self::MIN_MISSING_WORDS && $covered < $length / 3) {
                $missing[] = [...$piece, 'speaker' => null];
            }
        }
        $all = [...$segments, ...$this->clean($missing)];
        usort($all, fn (array $a, array $b): int => $a['start'] <=> $b['start']);
        return $all;
    }

    /**
     * Decide who said what. People chosen during the recording win; voices
     * told apart by the service only count if nobody was chosen.
     *
     * @param list<array{start: float, end: float, text: string, speaker: ?string}> $segments
     * @param list<array{from: float, name: string}> $turns Who was speaking from when on
     * @param callable(int): string $nameVoice Name for the nth voice, starting with 1
     */
    public function assignNames(array $segments, array $turns, callable $nameVoice): array {
        usort($turns, fn (array $a, array $b): int => $a['from'] <=> $b['from']);
        $segments = $this->dropFleetingVoices($segments);
        $voices = array_values(array_unique(array_filter(array_column($segments, 'speaker'), is_string(...))));
        $usesVoices = count($voices) > 1 && count(array_unique(array_column($turns, 'name'))) < 2;
        $voice = 0;
        foreach ($segments as &$segment) {
            if ($usesVoices) {
                // Text from the live recognition has no voice; stay with the last one
                $voice = $segment['speaker'] === null ? $voice : (int)array_search($segment['speaker'], $voices, true);
                $segment['name'] = $nameVoice($voice + 1);
                continue;
            }
            // Who was speaking for most of the sentence
            $middle = ($segment['start'] + $segment['end']) / 2;
            $segment['name'] = $turns[0]['name'] ?? $nameVoice(1);
            foreach ($turns as $turn) {
                if ($turn['from'] <= $middle) {
                    $segment['name'] = $turn['name'];
                }
            }
        }
        return $segments;
    }

    /** A single "yes" often counts as a person of its own. It then goes to whoever spoke before. */
    private function dropFleetingVoices(array $segments): array {
        $seconds = [];
        foreach ($segments as $segment) {
            if ($segment['speaker'] !== null) {
                $seconds[$segment['speaker']] = ($seconds[$segment['speaker']] ?? 0) + $segment['end'] - $segment['start'];
            }
        }
        $limit = min(self::FLEETING_SECONDS, array_sum($seconds) * self::FLEETING_SHARE);
        foreach ($segments as &$segment) {
            if ($segment['speaker'] !== null && $seconds[$segment['speaker']] < $limit) {
                $segment['speaker'] = null;
            }
        }
        return $segments;
    }

    /**
     * @param list<array{start: float, end: float, text: string, name: string}> $segments
     * @param array<string, string> $accounts User ID for names of people with an account
     */
    public function write(array $segments, bool $hasHeadings, array $accounts = []): string {
        $sections = [];
        foreach ($segments as $segment) {
            $last = array_key_last($sections);
            $continues = $last !== null && $sections[$last]['name'] === $segment['name']
                && ($segment['start'] - $sections[$last]['end'] < self::NEW_SECTION_AFTER_SECONDS
                    || count(explode(' ', implode(' ', $sections[$last]['paragraphs']))) < self::MIN_WORDS);
            if (!$continues) {
                $sections[] = [...$segment, 'paragraphs' => [$segment['text']]];
                continue;
            }
            $sections[$last]['end'] = max($sections[$last]['end'], $segment['end']);
            $paragraph = array_key_last($sections[$last]['paragraphs']);
            $text = $sections[$last]['paragraphs'][$paragraph];
            if (mb_strlen($text) >= self::PARAGRAPH_LENGTH && preg_match('/[.!?…]$/u', $text)) {
                $sections[$last]['paragraphs'][] = $segment['text'];
            } else {
                $sections[$last]['paragraphs'][$paragraph] = $text . ' ' . $segment['text'];
            }
        }
        $blocks = [];
        foreach ($sections as $section) {
            if ($hasHeadings) {
                $userId = $accounts[$section['name']] ?? null;
                $name = $userId === null
                    ? '**' . $this->escape($section['name']) . '**'
                    // Text shows this with the avatar
                    : sprintf('@[%s](mention://user/%s)', $this->escape(ltrim($section['name'], '@')), rawurlencode($userId));
                $blocks[] = sprintf('%s *(%s - %s)*', $name, $this->time($section['start']), $this->time($section['end']));
            }
            array_push($blocks, ...array_map($this->escape(...), $section['paragraphs']));
        }
        return implode("\n\n", $blocks);
    }

    /**
     * Separate title and date from the spoken text.
     *
     * @return array{string, string} Both parts joined are the whole content
     */
    public function split(string $content): array {
        if (preg_match(self::HEADING, $content, $match, PREG_OFFSET_CAPTURE)) {
            $start = $match[0][1];
        } elseif (preg_match('/^[*_]Scribe - .*[*_]\s*(?:^(?:---+|\*\*\*+|___+)\s*$)?\s*/m', $content, $match, PREG_OFFSET_CAPTURE)) {
            $start = $match[0][1] + strlen($match[0][0]);
        } else {
            $start = 0;
        }
        return [substr($content, 0, $start), substr($content, $start)];
    }

    /**
     * Separate the last paragraphs from everything above.
     *
     * @param int $paragraphs 0 for the whole spoken text
     * @return array{string, string} Both parts joined are the whole content
     */
    private function splitEnd(string $content, int $paragraphs): array {
        [$header, $body] = $this->split($content);
        if ($paragraphs === 0) {
            return [$header, $body];
        }
        preg_match_all('/\S.*?(?=\s*\n[ \t]*\n|\s*\z)/s', $body, $found, PREG_OFFSET_CAPTURE);
        $start = $found[0][max(0, count($found[0]) - $paragraphs)][1] ?? 0;
        return [$header . substr($body, 0, $start), substr($body, $start)];
    }

    /** Whether these paragraphs are what was recognized, whatever the punctuation and markup */
    public function endsWith(string $content, int $paragraphs, array $texts): bool {
        $letters = fn (string $text): string => mb_strtolower(preg_replace('/[^\p{L}\p{N}]+/u', '', html_entity_decode($text)) ?? '');
        $spoken = $letters(implode(' ', $texts));
        return $spoken !== '' && $letters($this->splitEnd($content, $paragraphs)[1]) === $spoken;
    }

    /** Whether the spoken text changed; a new title does not count */
    public function hashBody(string $content, int $paragraphs = 0): string {
        return hash('sha256', trim($this->splitEnd($content, $paragraphs)[1]));
    }

    public function replaceBody(string $content, string $body, int $paragraphs = 0): string {
        $header = rtrim($this->splitEnd($content, $paragraphs)[0]);
        return ($header === '' ? '' : $header . "\n\n") . $body . "\n";
    }

    private function time(float $seconds): string {
        $total = max(0, (int)$seconds);
        return sprintf('%02d:%02d:%02d', intdiv($total, 3600), intdiv($total, 60) % 60, $total % 60);
    }

    /** The text comes from a server and must not become links or markup */
    private function escape(string $text): string {
        $text = preg_replace('/[\\\\`*_\[\]<>|~&]/', '\\\\$0', $text) ?? '';
        return preg_replace(['/^([#+=:-])/', '/^(\d+)([.)])(?=\s|$)/'], ['\\\\$1', '$1\\\\$2'], $text) ?? '';
    }
}
