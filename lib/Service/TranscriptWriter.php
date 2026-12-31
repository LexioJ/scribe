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
    /** What begins so long after the end of the sound, nobody has said. The clocks of browser and server differ by less. */
    private const BEHIND_SECONDS = 0.3;
    /** A sentence that is there once more ends so long after it. Below that, somebody may have said it twice. */
    private const ECHO_BEHIND_SECONDS = 1;
    private const FLEETING_SECONDS = 3;
    private const FLEETING_SHARE = 0.02;
    private const MIN_MISSING_WORDS = 4;
    /** Whoever clicks along does not click for a "yes" */
    private const MIN_TURN_SECONDS = 2;
    /** So many changes of voice in a row without a click: somebody has stopped clicking */
    private const MISSED_IN_A_ROW = 10;
    /** … and a click may come so much later than the voice */
    private const CLICK_DELAY_SECONDS = 3;
    /** Names fit the voices if at least this share of the time below each of them is one voice */
    private const FITTING_SHARE = 0.75;
    /** So many times as many people as voices: the voices are wrong, not the clicks */
    private const TOO_MANY_PEOPLE = 2;
    /** Live text has no sentences to break at; a longer block is hard to read */
    private const PARAGRAPH_LENGTH = 600;
    /** Nobody can read a talk without pauses in one piece. The same as in src/utils/sections.js */
    private const LONG_CHARS = 1000;
    private const LONG_SECONDS = 90;
    /** A full stop behind these may belong to the word: "z. B.", "Dr. Kern". In case of doubt the section goes on. */
    private const NO_END = '/^["“„(]?(?:\p{L}|mrs?|ms|dr|prof|hrn?|mag|dipl|ing|e\.g|i\.e|z\.b|d\.h|u\.a|vs|approx|ca|bzw|inkl|incl|usw|etc|st|fr|nr|nos?)\.$/iu';
    /** So far a word of a speech server may lie behind the one before it in the whole text */
    private const LOOK_AHEAD_BYTES = 200;
    /** What may belong to the word before it: ".000", ":30", "-Mail", "'t", "%". No quotation marks and brackets that open. */
    private const PIECE = '/^[^\p{L}\p{N}\s"“„«»‚‘(\[{¿¡]/u';
    /** Nobody puts spaces between the words of these. Thai and its neighbours have some between parts of a sentence. */
    private const CHINESE = '\p{Han}\p{Hiragana}\p{Katakana}ー。、！？，：；「」『』（）';
    private const UNSPACED = self::CHINESE . '\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}';
    private const SENTENCE_END = '.!?…。！？';
    private const HEADING = '/^.*\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\).*$/m';
    /** Headings of the overview in all languages and versions, the same as WRITTEN in src/utils/noteKinds.js */
    private const OVERVIEW = '/^## (?:Overview|Überblick)\s*$/u';
    /** In bold up to 1.3.0, then as a heading */
    private const KIND = '/^(?<level>#{3,6} )?(?:(?<bold>\*\*)|(?(level)|(?!)))(?:Decisions|Tasks|Open questions|Notes|Key points|Beschlüsse|Aufgaben|Offene Fragen|Notizen|Kernpunkte)(?(bold)\*\*)\s*$/u';
    /** Above what was said, as soon as there is an overview */
    private const TRANSCRIPT = '/^## (?:Transcript|Mitschrift)\s*$/u';
    private const LIST_LINE = '/^\s*(?:[-*+]|\d+[.)])\s|^[ \t]+\S/';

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
        $attached = $this->findAttached($words, $segments);
        foreach ($words as $i => $word) {
            if (!is_array($word) || !is_string($word['word'] ?? null) || !is_numeric($word['start'] ?? null) || !is_numeric($word['end'] ?? null)) {
                return [];
            }
            $speaker = $this->voiceOf($word, $segments);
            $last = array_key_last($sentences);
            $text = trim($word['word']);
            // "Spoiler-Alarm" comes as "Spoiler" and "-Alarm", sometimes with a wrong gap in between, and "48.000" as "48" and ".000"
            $isAttached = $attached[$i];
            $isSameWord = $last !== null && ($isAttached === null ? $isOpen && $this->looksAttached($sentences[$last]['text'], $text) : $isAttached === true);
            if ($isSameWord || ($isOpen && $speaker === $sentences[$last]['speaker'] && $word['start'] - $sentences[$last]['end'] < self::SENTENCE_GAP_SECONDS)) {
                $before = $sentences[$last]['text'];
                $sentences[$last]['text'] = match (true) {
                    $isSameWord, $isAttached === 'close' => $before . $text,
                    $isAttached === false => "$before $text",
                    default => $this->join($before, $text),
                };
                $sentences[$last]['end'] = (float)$word['end'];
            } else {
                $sentences[] = ['start' => (float)$word['start'], 'end' => (float)$word['end'], 'text' => $text, 'speaker' => $speaker];
            }
            $isOpen = !preg_match('/[' . self::SENTENCE_END . ']["”“»«」』]?$/u', $text);
        }
        return $sentences;
    }

    /**
     * Whisper cuts "48.000" into "48" and ".000", and "20:30" into "20" and ":30". Only a space in front of a word tells where a
     * new one begins. Some servers keep it, others take it away, but nearly all of them send the whole text as well.
     *
     * Chinese and Thai have no spaces at all between words, so nearly every one is 'close' there, and a sentence may end in between.
     * The same for "Kolleg(innen)", which comes as "Kolleg" and "(innen)".
     *
     * @return array<int, bool|string|null> true: a piece of the word before it. 'close': only without a space in the text.
     *   null if the server does not tell
     */
    private function findAttached(array $words, array $segments): array {
        $texts = array_map(fn ($word): string => is_array($word) && is_string($word['word'] ?? null) ? $word['word'] : '', $words);
        $hasSpaces = preg_grep('/^\s/u', $texts) !== [];
        // Between two segments nobody knows it: servers take away the spaces there
        $whole = implode("\n", array_map(fn ($segment): string => is_array($segment) && is_string($segment['text'] ?? null)
            ? trim(preg_replace('/\s+/u', ' ', $segment['text']) ?? '') : '', $segments));
        // Some servers build it from the words, with a space between all of them. Then "E -Mail" stands there and says nothing.
        $isBuilt = trim(preg_replace('/\s+/', ' ', $whole) ?? '') === implode(' ', array_filter(array_map(trim(...), $texts), fn (string $text): bool => $text !== ''));
        $attached = [];
        $at = 0;
        $wasFound = false;
        foreach ($texts as $i => $text) {
            $word = trim($text);
            // Never far away, otherwise a word that is missing there would be taken for a later one
            $found = $word === '' ? false : strpos(substr($whole, $at, self::LOOK_AHEAD_BYTES), $word);
            $between = $found === false ? null : substr($whole, $at, $found);
            $attached[$i] = match (true) {
                !preg_match(self::PIECE, $word) => match (true) {
                    $hasSpaces && preg_match('/^\s/u', $text) === 1 => false,
                    // Only if the word before it is there as well
                    $wasFound && $between === '' => 'close',
                    $between === ' ' && !$isBuilt => false,
                    default => null,
                },
                // Its own space is certain, also at a border
                $hasSpaces && preg_match('/^\s/u', $text) === 1 => false,
                $between !== null && $between !== '' && trim($between, "\n") === '' => null,
                $hasSpaces, $between === '' => true,
                $between === ' ' && $isBuilt && preg_match('/^-\p{L}/u', $word) === 1 => null,
                // Nobody writes "48 .000", so such a text is built from the words as well
                $between === ' ' => $i > 0 && preg_match('/\d$/', trim($texts[$i - 1])) && preg_match('/^[.,:]\d/', $word),
                default => null,
            };
            $at += $found === false ? 0 : $found + strlen($word);
            $wasFound = $found !== false;
        }
        return $attached;
    }

    /** Only what is certain without the whole text: "48" and ".000", "9" and ",", "E" and "-Mail", "don" and "'t" */
    private function looksAttached(string $before, string $word): bool {
        return preg_match('/^(?:-[\p{L}\d]|[.,:;!?…]+$|[\'’](?:t|s|re|ve|ll|d|m)(?!\p{L}))/iu', $word) === 1
            || (preg_match('/\d$/', $before) && preg_match('/^[.,:]\d/', $word));
    }

    /** With a space, except between two words of a language that has none */
    private function join(string $before, string $after): string {
        $isChinese = preg_match('/[' . self::CHINESE . ']$/u', $before) === 1 && preg_match('/^[' . self::CHINESE . ']/u', $after) === 1;
        return $before . ($isChinese ? '' : ' ') . $after;
    }

    /** Where nobody writes spaces, two signs of Chinese or four of Thai count as a word */
    private function countWords(string $text): int {
        return preg_match_all('/[' . self::CHINESE . ']{1,2}|[\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}]{1,4}|[^\s' . self::UNSPACED . ']+/u', $text) ?: 0;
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
                && $this->countWords($segment['text']) > ($segment['end'] - $segment['start']) * self::IMPOSSIBLE_WORDS_PER_SECOND;
            if ($segment['text'] !== '' && !$isEcho) {
                $cleaned[] = $segment;
            }
        }
        return $cleaned;
    }

    /**
     * Whisper goes on behind the end now and then: with a sentence nobody has said, or with the last one once more, half a
     * minute long. In case of doubt the text stays.
     *
     * @param list<array{start: float, end: float, text: string, speaker: string|null}> $segments
     * @param float $duration Seconds of sound, rather too many than too few
     */
    public function endWithSound(array $segments, float $duration): array {
        $words = fn (string $text): string => ' ' . trim(preg_replace('/[^\p{L}\p{N}]+/u', ' ', mb_strtolower($text)) ?? '') . ' ';
        $kept = [];
        foreach ($segments as $segment) {
            $before = $kept === [] ? '' : $words(end($kept)['text']);
            $isEcho = $kept !== [] && $segment['end'] > $duration + self::ECHO_BEHIND_SECONDS && trim($words($segment['text'])) !== ''
                && end($kept)['speaker'] === $segment['speaker'] && str_ends_with($before, $words($segment['text']));
            if ($isEcho || $segment['start'] > $duration + self::BEHIND_SECONDS) {
                continue;
            }
            $kept[] = [...$segment, 'end' => min($segment['end'], max($segment['start'], $duration))];
        }
        return $kept;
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
            $words = $this->countWords($piece['text']);
            if ($words >= self::MIN_MISSING_WORDS && $covered < $length / 3) {
                $missing[] = [...$piece, 'speaker' => null];
            }
        }
        $all = [...$segments, ...$this->clean($missing)];
        usort($all, fn (array $a, array $b): int => $a['start'] <=> $b['start']);
        return $all;
    }

    /** A server has told the voices apart during the recording already, and people have given them their names */
    public function hasHeardVoices(array $turns): bool {
        $heard = array_filter($turns, fn (array $turn): bool => ($turn['kind'] ?? 'heard') === 'heard');
        return count(array_unique(array_column($heard, 'name'))) > 1;
    }

    /**
     * Decide who said what. Voices heard during the recording win, and so do people if somebody has really clicked along.
     * Otherwise the voices of the service count: entering names must never make the result worse. Nobody guesses which name
     * belongs to which voice; only a section that was given to somebody by hand keeps its name.
     *
     * @param list<array{start: float, end: float, text: string, speaker: ?string}> $segments
     * @param list<array{from: float, name: string, kind?: string}> $turns Who was speaking from when on. kind: 'heard' by
     *   a server, 'clicked', 'given' to a section by hand, or 'added', if nobody has said that this one is speaking
     * @param callable(int): string $nameVoice Name for the nth voice, starting with 1
     */
    public function assignNames(array $segments, array $turns, callable $nameVoice): array {
        usort($turns, fn (array $a, array $b): int => $a['from'] <=> $b['from']);
        $segments = $this->dropFleetingVoices($segments);
        $voices = array_unique(array_filter(array_column($segments, 'speaker'), is_string(...)));
        $usesVoices = count($voices) > 1 && !$this->hasHeardVoices($turns) && !$this->hasClickedAlong($segments, $turns);
        $numbers = [];
        $number = 1;
        foreach ($segments as &$segment) {
            $turn = $this->turnOf($segment, $turns);
            if ($usesVoices && ($turn['kind'] ?? null) !== 'given') {
                // Text from the live recognition has no voice; stay with the last one
                if ($segment['speaker'] !== null) {
                    $number = $numbers[$segment['speaker']] ??= count($numbers) + 1;
                }
                $segment['name'] = $nameVoice($number);
                continue;
            }
            $segment['name'] = $turn['name'] ?? $nameVoice(1);
        }
        return $segments;
    }

    /** Who was speaking for most of the sentence */
    private function turnOf(array $segment, array $turns): ?array {
        $middle = ($segment['start'] + $segment['end']) / 2;
        $found = $turns[0] ?? null;
        foreach ($turns as $turn) {
            if ($turn['from'] <= $middle) {
                $found = $turn;
            }
        }
        return $found;
    }

    /**
     * Whether the clicks say who was speaking, or somebody has only entered the names, or stopped clicking after a while.
     * Late and forgotten clicks are normal, and a server hears changes where there are none. So the names only go if they do not
     * fit the voices, and less than half of the changes were clicked or many in a row were not. Never if the service has
     * hardly heard any voices for so many people, and somebody was still clicking in the second half.
     */
    private function hasClickedAlong(array $segments, array $turns): bool {
        $clicks = [];
        $last = $turns[0]['name'] ?? null;
        foreach ($turns as $turn) {
            // Back to whoever it was before others were added is no change
            if (($turn['kind'] ?? null) === 'clicked' && $turn['name'] !== $last) {
                $clicks[] = $turn['from'];
                $last = $turn['name'];
            }
        }
        if ($clicks === []) {
            return false;
        }
        $seconds = $voices = $people = [];
        foreach ($segments as $segment) {
            ['name' => $name, 'kind' => $kind] = $this->turnOf($segment, $turns) + ['kind' => 'heard'];
            if ($kind === 'clicked') {
                $people[$name] = true;
            }
            if ($segment['speaker'] !== null) {
                $voices[$segment['speaker']] = true;
                $seconds[$name][$segment['speaker']] = ($seconds[$name][$segment['speaker']] ?? 0) + $segment['end'] - $segment['start'];
            }
        }
        // A service that hears two voices where somebody has clicked for five people cannot tell them apart. But whoever has
        // stopped clicking early has everything after that below one name, and that is worse.
        $goesOn = end($clicks) >= max(array_column($segments, 'end')) / 2;
        if ($goesOn && count($people) >= count($voices) * self::TOO_MANY_PEOPLE) {
            return true;
        }
        if (array_sum(array_map(max(...), $seconds)) >= array_sum(array_map(array_sum(...), $seconds)) * self::FITTING_SHARE) {
            return true;
        }
        $changes = $this->listChanges($segments);
        $next = $missed = $most = 0;
        foreach ($changes as $change) {
            $missed++;
            while ($next < count($clicks) && $clicks[$next] <= $change + self::CLICK_DELAY_SECONDS) {
                $next++;
                $missed = 0;
            }
            $most = max($most, $missed);
        }
        return count($clicks) * 2 >= count($changes) && $most < self::MISSED_IN_A_ROW;
    }

    /** @return list<float> when another voice begins to speak, without short remarks */
    private function listChanges(array $segments): array {
        $join = function (array $all): array {
            $joined = [];
            foreach ($all as $segment) {
                $last = array_key_last($joined);
                if ($last !== null && $joined[$last]['speaker'] === $segment['speaker']) {
                    $joined[$last]['end'] = $segment['end'];
                } else {
                    $joined[] = $segment;
                }
            }
            return $joined;
        };
        $spoken = array_filter($segments, fn (array $segment): bool => $segment['speaker'] !== null);
        $long = array_filter($join($spoken), fn (array $turn): bool => $turn['end'] - $turn['start'] >= self::MIN_TURN_SECONDS);
        return array_slice(array_column($join($long), 'start'), 1);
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
        // A dictation has paragraphs, see below
        $pieces = $segments;
        while (($segment = array_shift($pieces)) !== null) {
            $last = array_key_last($sections);
            // Without headings nobody sees a name, and a wrong voice would end the paragraph in the middle of a sentence
            $continues = $last !== null && !($segment['startsSection'] ?? false) && (!$hasHeadings || $sections[$last]['name'] === $segment['name'])
                && ($segment['start'] - $sections[$last]['end'] < self::NEW_SECTION_AFTER_SECONDS
                    // Two words behind a border are the end of a talk ("Vielen Dank."), and do not wait for the next speaker
                    || ($this->countWords(implode(' ', $sections[$last]['paragraphs'])) < self::MIN_WORDS && !($sections[$last]['startsSection'] ?? false)));
            if ($continues && $hasHeadings && ($cut = $this->cutLong($sections[$last], $segment)) !== null) {
                array_unshift($pieces, ...$cut);
                continue;
            }
            if (!$continues) {
                $sections[] = [...$segment, 'paragraphs' => [$segment['text']]];
                continue;
            }
            if ($segment['start'] - $sections[$last]['end'] >= self::NEW_SECTION_AFTER_SECONDS) {
                // Only a word or two before a long silence, which is no speech
                $sections[$last]['speaksSince'] = $segment['start'];
            }
            $sections[$last]['end'] = max($sections[$last]['end'], $segment['end']);
            $paragraph = array_key_last($sections[$last]['paragraphs']);
            $text = $sections[$last]['paragraphs'][$paragraph];
            if (mb_strlen($text) >= self::PARAGRAPH_LENGTH && preg_match('/[' . self::SENTENCE_END . ']$/u', $text)) {
                $sections[$last]['paragraphs'][] = $segment['text'];
            } else {
                $sections[$last]['paragraphs'][$paragraph] = $this->join($text, $segment['text']);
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
     * A section that has become long ends with its sentence, and at twice the length in any case. See cutLong() in
     * src/utils/sections.js: both have to pass tests/sections.json.
     *
     * @return list<array>|null the two parts of the segment, or only the second one; null if the section goes on
     */
    private function cutLong(array $last, array $segment): ?array {
        // What has been cut off already ends the section
        if ($segment['isEnd'] ?? false) {
            return null;
        }
        $before = implode(' ', $last['paragraphs']);
        $seconds = $last['end'] - ($last['speaksSince'] ?? $last['start']);
        $isLong = fn (int $times): bool => mb_strlen($before) >= self::LONG_CHARS * $times || $seconds >= self::LONG_SECONDS * $times;
        if (!$isLong(1)) {
            return null;
        }
        $at = $this->findNextSentence($before, $segment['text']);
        if ($at === null && !$isLong(2)) {
            return null;
        }
        $at ??= 0;
        $border = max($last['end'], $segment['start'] + ($segment['end'] - $segment['start']) * $at / strlen($segment['text']));
        $rest = [...$segment, 'text' => substr($segment['text'], $at), 'start' => $border, 'end' => max($border, $segment['end']), 'startsSection' => true];
        return $at === 0 ? [$rest] : [[...$segment, 'text' => rtrim(substr($segment['text'], 0, $at)), 'end' => $border, 'isEnd' => true], $rest];
    }

    /** Where in the text a new sentence begins, in bytes; 0 if the one before has ended already */
    private function findNextSentence(string $before, string $text): ?int {
        $word = preg_match('/\S+$/u', $before, $match) ? $match[0] : '';
        preg_match_all('/\S+/u', $text, $words, PREG_OFFSET_CAPTURE);
        foreach ($words[0] as [$next, $at]) {
            if (preg_match('/[.!?…。！？]["“”»«)]*$/u', $word) && !preg_match('/^\d+\.$/', $word) && !preg_match(self::NO_END, $word) && !preg_match('/^\p{Ll}/u', $next)) {
                return $at;
            }
            $word = $next;
        }
        return null;
    }

    /**
     * Separate title, date and overview from the spoken text.
     *
     * @param bool $hasHeadings false for a dictation, which has no overview: all lists in it were said
     * @return array{string, string} Both parts joined are the whole content. Only what belongs to the overview, but stands
     *   between the sections, is in the first one: nobody has said it.
     */
    public function split(string $content, bool $hasHeadings = false): array {
        if (preg_match(self::HEADING, $content, $match, PREG_OFFSET_CAPTURE)) {
            $above = substr($content, 0, $match[0][1]);
            [$late, $title, $body] = $this->takeOutOverview(substr($content, $match[0][1]), preg_match(self::OVERVIEW . 'm', $content) === 1);
            if ($late !== '') {
                // The heading of the transcript stands once, below everything that was written down
                $last = (int)strrpos("\n" . rtrim($above), "\n");
                if (preg_match(self::TRANSCRIPT, substr($above, $last))) {
                    $title = substr($above, $last);
                    $above = substr($above, 0, $last);
                }
            }
            return [$above . $late . $title, $body];
        } elseif (preg_match('/^[*_]Scribe - .*[*_]\s*(?:^(?:---+|\*\*\*+|___+)\s*$)?\s*/m', $content, $match, PREG_OFFSET_CAPTURE)) {
            $start = $match[0][1] + strlen($match[0][0]);
            // Nothing was recognized so far, but something may have been written down
            if ($hasHeadings) {
                $start += $this->overviewLength(substr($content, $start));
            }
        } else {
            $start = 0;
        }
        return [substr($content, 0, $start), substr($content, $start)];
    }

    /**
     * Two people may write at the same moment, one of them the first section and the other one an entry. Then the overview, or
     * a part of it, may stand below that section. The rules are those of findLateParts() in src/utils/lateOverview.js.
     *
     * @param string $body from the first section on
     * @param bool $hasOverview whether its heading stands anywhere
     * @return array{string, string, string} these parts, the heading of the transcript if it stands behind one, and everything else
     */
    private function takeOutOverview(string $body, bool $hasOverview): array {
        $lines = preg_split('/(?<=\n)/', $body) ?: [];
        $count = count($lines);
        $skipEmpty = function (int $i) use ($lines, $count): int {
            while ($i < $count && trim($lines[$i]) === '') {
                $i++;
            }
            return $i;
        };
        $late = '';
        $title = '';
        $rest = '';
        for ($i = 0; $i < $count;) {
            $hasHeading = preg_match(self::OVERVIEW, $lines[$i]) === 1;
            $end = null;
            $next = $hasHeading ? $skipEmpty($i + 1) : $i;
            $isInBold = $next < $count && !str_starts_with($lines[$next], '#');
            while ($next < $count && preg_match(self::KIND, $lines[$next])) {
                $list = $skipEmpty($next + 1);
                $next = $list;
                while ($next < $count && preg_match(self::LIST_LINE, $lines[$next])) {
                    $next = $skipEmpty($next + 1);
                }
                if ($next === $list) {
                    // Somebody may have removed a list while others were writing: its name is left behind
                    if ($hasHeading && $next < $count && preg_match(self::KIND, $lines[$next])) {
                        continue;
                    }
                    break;
                }
                $end = $next;
            }
            $part = $end === null ? '' : implode('', array_slice($lines, $i, $end - $i));
            if ($hasHeading && $end !== null && $end < $count && preg_match(self::TRANSCRIPT, $lines[$end])) {
                $title = rtrim($lines[$end]) . "\n\n";
                $end = $skipEmpty($end + 1);
            }
            $isBetween = $end === $count || ($end !== null && (preg_match(self::HEADING, $lines[$end]) || preg_match(self::OVERVIEW, $lines[$end])));
            // Without its heading only if there is an overview elsewhere, or an entry has a time. An item of an agenda may be called "Notes".
            if ($end !== null && ($hasHeading || ($isBetween && (($hasOverview && $isInBold) || preg_match('/\(\d\d:\d\d:\d\d\)[*_]?\s*$/m', $part))))) {
                $late .= rtrim($part) . "\n\n";
                $i = $end;
                continue;
            }
            $rest .= $lines[$i++];
        }
        return [$late, $title, $rest];
    }

    /**
     * How far the overview reaches, as written by src/utils/notesDocument.js: a heading, then a heading or a bold line and a
     * list for each kind of entry, and at last the heading of the transcript. Line by line, because an expression for all of it gives up on long lists.
     */
    private function overviewLength(string $text): int {
        $length = 0;
        $position = 0;
        $isInside = false;
        foreach (preg_split('/(?<=\n)/', $text) ?: [] as $line) {
            $position += strlen($line);
            if (trim($line) === '') {
                continue;
            }
            if (!$isInside) {
                if (!str_starts_with($line, '## ')) {
                    return 0;
                }
                $isInside = true;
            } elseif (preg_match(self::LIST_LINE, $line) || preg_match(self::TRANSCRIPT, $line)) {
                $length = $position;
            } elseif (!preg_match('/^\*\*.+\*\*\s*$/', $line) && !preg_match(self::KIND, $line) && !($length > 0 && preg_match(self::OVERVIEW, $line))) {
                break;
            }
        }
        return $length;
    }

    /**
     * Separate the last paragraphs from everything above.
     *
     * @param int $paragraphs 0 for the whole spoken text
     * @return array{string, string} Both parts joined are the whole content
     */
    private function splitEnd(string $content, int $paragraphs, bool $hasHeadings = false): array {
        [$header, $body] = $this->split($content, $hasHeadings);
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

    /** Whether the spoken text changed; a new title and entries in the overview do not count */
    public function hashBody(string $content, int $paragraphs = 0, bool $hasHeadings = false): string {
        return hash('sha256', trim($this->splitEnd($content, $paragraphs, $hasHeadings)[1]));
    }

    /**
     * Whether somebody has typed something, although nothing was recognized while recording. It cannot be told apart from
     * the overview with certainty, for example a remark between two of its lists.
     */
    public function hasOwnText(string $content): bool {
        return !$this->hasSections($content) && trim($this->split($content, true)[1]) !== '';
    }

    private function hasSections(string $content): bool {
        return preg_match(self::HEADING, $content) === 1;
    }

    public function replaceBody(string $content, string $body, int $paragraphs = 0, bool $hasHeadings = false): string {
        // Without any recognized text there is nothing to replace: all of it belongs to the user
        $header = rtrim($hasHeadings && !$this->hasSections($content) ? $content : $this->splitEnd($content, $paragraphs, $hasHeadings)[0]);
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
