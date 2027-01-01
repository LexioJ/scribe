<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

/**
 * Headings people have put between the sections of a transcript, to divide it by topics (isTopic() in
 * src/utils/transcriptDocument.js). Nobody has said them, so they are no edit, and they have to find their place in the more
 * accurate text.
 *
 * Its sections begin elsewhere, and the times of live text are up to some seconds late. So the words around a heading say
 * where it belongs, and the time only where to look for them. The document is the only place where a topic is stored:
 * whoever renames, moves or removes one while the server is working has done all there is to do.
 */
class TranscriptTopics {
    /** Three to six. Title, overview and transcript have the others, and they stay an edit. */
    private const TOPIC = '/^#{3,6}(?:[ \t].*)?$/u';
    private const SECTION = '/\((\d\d):(\d\d):(\d\d) - (\d\d):(\d\d):(\d\d)\)/';
    /** So many words on either side are compared */
    private const WORDS = 8;
    /** Live text is up to 2 s late, the document has full seconds, and speech servers are up to 1 s off */
    private const TOLERANCE_SECONDS = 5;
    /** With fewer of the same words the time decides */
    private const MIN_ALIKE = 0.4;
    /** "Ja. Genau." may stand there several times: the closest one counts */
    private const DISTANCE_COSTS = 0.1;

    /** @return list<string> all headings of these levels, also of the overview, and those with a time */
    public function listHeadings(#[\SensitiveParameter] string $content): array {
        return array_values(preg_grep(self::TOPIC, array_map(rtrim(...), explode("\n", $content))) ?: []);
    }

    /** @return list<string> their lines, as they stand there */
    public function listLines(#[\SensitiveParameter] string $body): array {
        return array_values(array_filter(array_map(rtrim(...), explode("\n", $body)), $this->isTopic(...)));
    }

    /** What was said. Without a heading, not a single letter is different. */
    public function without(#[\SensitiveParameter] string $body): string {
        $kept = [];
        $isBehind = false;
        foreach (explode("\n", $body) as $line) {
            if ($this->isTopic(rtrim($line))) {
                $isBehind = true;
            } elseif (!$isBehind || trim($line) !== '') {
                $kept[] = $line;
                $isBehind = false;
            }
        }
        return implode("\n", $kept);
    }

    /**
     * @param string $body from the first section on, with the bare names of those who are mentioned
     * @return list<array{lines: list<string>, before: list<string>, after: list<string>, time: float, within: float}> time:
     *   where to look for it, INF at the end. Several without a word in between are one.
     */
    public function find(#[\SensitiveParameter] string $body): array {
        $words = [];
        $sections = [];
        $topics = [];
        foreach (explode("\n", $body) as $line) {
            $line = rtrim($line);
            if (preg_match(self::SECTION, $line, $time)) {
                $seconds = fn (int $i): int => (int)$time[$i] * 3600 + (int)$time[$i + 1] * 60 + (int)$time[$i + 2];
                $sections[] = ['start' => $seconds(1), 'end' => $seconds(4), 'from' => count($words)];
            } elseif (!$this->isTopic($line)) {
                array_push($words, ...$this->words($line));
            } elseif ($topics !== [] && end($topics)['at'] === count($words)) {
                $topics[array_key_last($topics)]['lines'][] = $line;
            } else {
                $topics[] = ['lines' => [$line], 'at' => count($words)];
            }
        }
        return array_map(fn (array $topic): array => [
            'lines' => $topic['lines'],
            'before' => array_slice($words, max(0, $topic['at'] - self::WORDS), min($topic['at'], self::WORDS)),
            'after' => array_slice($words, $topic['at'], self::WORDS),
            ...$this->when($topic['at'], $sections, count($words)),
        ], $topics);
    }

    /** @return array{time: float, within: float} */
    private function when(int $at, array $sections, int $count): array {
        if ($at === $count) {
            return ['time' => INF, 'within' => 0.0];
        }
        foreach ($sections as $i => ['start' => $start, 'end' => $end, 'from' => $from]) {
            $next = $sections[$i + 1]['from'] ?? $count;
            if ($from <= $at && $at < $next) {
                // Somebody has divided this section. Nobody speaks evenly, so it may be far off.
                $length = max(0, $end - $start);
                return ['time' => $start + 0.5 + $length * ($at - $from) / ($next - $from), 'within' => self::TOLERANCE_SECONDS + ($at > $from ? $length / 3 : 0)];
            }
        }
        return ['time' => 0.0, 'within' => (float)self::TOLERANCE_SECONDS];
    }

    /**
     * Where they belong in another text of the same speech.
     *
     * @param list<array{before: list<string>, after: list<string>, time: float, within: float}> $topics see find()
     * @param list<array{time: float, at: int, within: float}> $borders where a topic may begin: at which word, and when. within:
     *   how far off that may be
     * @param list<string> $words all of this text, see words()
     * @return list<int|null> the border for each of them, in the same order; null: behind everything
     */
    public function place(#[\SensitiveParameter] array $topics, array $borders, #[\SensitiveParameter] array $words): array {
        $places = [];
        $first = 0;
        $end = count($borders);
        $borders[] = ['time' => $borders === [] ? 0.0 : max(array_column($borders, 'time')), 'at' => count($words), 'within' => 0.0];
        foreach ($topics as $topic) {
            $best = null;
            $highest = 0.0;
            $closest = $end;
            $least = INF;
            for ($i = $topic['time'] === INF ? $end : $first; $i < $end + 1; $i++) {
                ['time' => $time, 'at' => $at, 'within' => $within] = $borders[$i];
                $within += $topic['within'];
                $distance = $topic['time'] === INF ? 0.0 : abs($time - $topic['time']);
                if ($distance < $least) {
                    [$least, $closest] = [$distance, $i];
                }
                if ($distance > $within) {
                    continue;
                }
                $isAlike = $this->countAlike($topic['before'], array_slice($words, max(0, $at - self::WORDS), min($at, self::WORDS)))
                    + $this->countAlike($topic['after'], array_slice($words, $at, self::WORDS));
                $share = $isAlike / max(1, count($topic['before']) + count($topic['after']));
                $score = $share - ($within > 0 ? self::DISTANCE_COSTS * $distance / $within : 0);
                if ($share >= self::MIN_ALIKE && $score > $highest) {
                    [$highest, $best] = [$score, $i];
                }
            }
            $first = $best ?? $closest;
            $places[] = $first === $end ? null : $first;
        }
        return $places;
    }

    /** @return list<string> Where nobody writes spaces, every sign is one */
    public function words(#[\SensitiveParameter] string $text): array {
        preg_match_all('/[\p{Han}\p{Hiragana}\p{Katakana}\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}]|[^\P{L}\p{Han}\p{Hiragana}\p{Katakana}\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}]+|\p{N}+/u', mb_strtolower($text), $found);
        return $found[0];
    }

    /** How many words are the same, in the same order */
    private function countAlike(array $one, array $other): int {
        $row = array_fill(0, count($other) + 1, 0);
        foreach ($one as $word) {
            $before = 0;
            foreach ($other as $i => $same) {
                [$before, $row[$i + 1]] = [$row[$i + 1], $word === $same ? $before + 1 : max($row[$i + 1], $row[$i])];
            }
        }
        return end($row);
    }

    /** One with a time is taken for a section, by the page as well */
    private function isTopic(string $line): bool {
        return preg_match(self::TOPIC, $line) === 1 && preg_match(self::SECTION, $line) !== 1;
    }
}
