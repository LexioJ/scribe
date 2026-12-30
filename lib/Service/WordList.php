<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use InvalidArgumentException;

/**
 * Names and technical terms with their right spelling, and what speech
 * recognition writes instead. src/utils/words.js corrects live text the same way.
 */
class WordList {
    private const MAX_WORDS = 200;
    private const MAX_HEARD = 10;
    private const MAX_LENGTH = 60;
    /** Whisper reads only about the last 220 tokens */
    private const MAX_HINT_LENGTH = 500;
    /** What speech recognition makes of "20. Jänner", see src/utils/words.js */
    private const JAENNER = '/(?<![\p{L}\p{N}])((?:\d{1,2}\.|(?:ers|zwei|drit|vier|fünf|sechs|sieb|sieben|ach|neun|elf|zwölf|\p{L}*zehn)ten|\p{L}*(?:zwanzig|dreißig)sten|ende|anfang|mitte)\s+)(?:nähner|jähner|jäner|janer|jänger|jänne|jenner)(?![\p{L}\p{N}])/iu';

    /**
     * @param array $words Untrusted input
     * @return list<array{word: string, heard: list<string>}>
     */
    public function clean(array $words): array {
        return array_map(
            fn (array $entry): array => ['word' => $entry['word'], 'heard' => array_slice($entry['heard'], 0, self::MAX_HEARD)],
            array_slice($this->read($words), 0, self::MAX_WORDS),
        );
    }

    /** @return list<array{word: string, heard: list<string>}> All of them, however many there are */
    private function read(array $words): array {
        $cleaned = [];
        foreach ($words as $entry) {
            $word = $this->cleanText(is_array($entry) ? $entry['word'] ?? null : null);
            if ($word === '') {
                continue;
            }
            $heard = is_array($entry['heard'] ?? null) ? array_map($this->cleanText(...), $entry['heard']) : [];
            $heard = array_filter($heard, fn (string $text): bool => $text !== '' && $text !== $word);
            $cleaned[$word] = ['word' => $word, 'heard' => array_values(array_unique($heard))];
        }
        return array_values($cleaned);
    }

    /**
     * A page sends its whole list, and meanwhile another one may have remembered a corrected word. So only what has changed
     * in this page since it was loaded is taken over.
     *
     * @param list<array{word: string, heard: list<string>}> $stored
     * @param array $words Untrusted, the list as the page wants it
     * @param ?array $before Untrusted, the list as the page had loaded it. null: a page from before an update, which does not
     *   tell. Then nobody knows whether something was removed or is new, so nothing goes.
     * @return list<array{word: string, heard: list<string>}>
     * @throws InvalidArgumentException If there are too many. Nothing is left out without a word.
     */
    public function merge(array $stored, array $words, ?array $before): array {
        $heardOf = fn (array $list): array => array_column($this->read($list), 'heard', 'word');
        [$now, $wanted, $known] = [$heardOf($stored), $heardOf($words), $heardOf($before ?? [])];
        $merged = [];
        foreach ($wanted as $word => $heard) {
            $isKnown = array_key_exists($word, $known);
            $isStored = array_key_exists($word, $now);
            $added = array_diff($heard, $known[$word] ?? []);
            if ($isKnown && !$isStored && $added === []) {
                continue; // Removed elsewhere
            }
            $removed = array_diff($known[$word] ?? [], $heard);
            // In the order of the page, then what was remembered elsewhere
            $others = array_diff($now[$word] ?? [], $heard, $removed);
            $kept = $isStored ? array_filter($heard, fn (string $spelling): bool => in_array($spelling, $now[$word], true) || in_array($spelling, $added, true)) : $heard;
            $merged[$word] = [...$kept, ...$others];
        }
        foreach ($now as $word => $heard) {
            if (array_key_exists($word, $wanted)) {
                continue;
            }
            $isKnown = array_key_exists($word, $known);
            // Removed here. Only a spelling this page did not know yet stays.
            $rest = $isKnown ? array_diff($heard, $known[$word]) : $heard;
            if (!$isKnown || $rest !== []) {
                $merged[$word] = $rest;
            }
        }
        if (count($merged) > self::MAX_WORDS || max([0, ...array_map(count(...), $merged)]) > self::MAX_HEARD) {
            throw new InvalidArgumentException('Too many words');
        }
        return array_map(fn (int|string $word): array => ['word' => (string)$word, 'heard' => array_values($merged[$word])], array_keys($merged));
    }

    /**
     * Remember a corrected word.
     *
     * @param list<array{word: string, heard: list<string>}> $words
     * @return list<array{word: string, heard: list<string>}>
     * @throws InvalidArgumentException If it cannot be stored
     */
    public function add(array $words, string $word, string $heard): array {
        [$word, $heard] = [$this->cleanText($word), $this->cleanText($heard)];
        if ($word === '' || $heard === '' || $word === $heard) {
            throw new InvalidArgumentException('Two different spellings are needed');
        }
        $spellings = [];
        $others = [];
        foreach ($words as $entry) {
            // What was thought to be right before turned out to be wrong
            if ($entry['word'] === $word || $entry['word'] === $heard) {
                array_push($spellings, ...$entry['heard']);
                continue;
            }
            $entry['heard'] = array_values(array_filter($entry['heard'], fn (string $other): bool => mb_strtolower($other) !== mb_strtolower($heard)));
            $others[] = $entry;
        }
        if (count($others) >= self::MAX_WORDS) {
            throw new InvalidArgumentException('Too many words');
        }
        // The newest spelling comes first, so it is kept if there are too many
        return $this->clean([...$others, ['word' => $word, 'heard' => [$heard, ...$spellings]]]);
    }

    /**
     * Hint for the speech server. Whisper copies its style: with commas between
     * the words, it wrote commas instead of full stops.
     *
     * @param list<array{word: string, heard: list<string>}> $words The last ones matter most
     */
    public function hint(array $words): string {
        $hint = '';
        foreach (array_reverse($words) as ['word' => $word]) {
            $longer = $word . ($hint === '' ? '' : '. ' . $hint);
            if (mb_strlen($longer) > self::MAX_HINT_LENGTH) {
                break;
            }
            $hint = $longer;
        }
        return $hint === '' ? '' : $hint . '.';
    }

    /** @param list<array{word: string, heard: list<string>}> $words Later ones win */
    public function correct(string $text, array $words): string {
        $text = preg_replace(self::JAENNER, '$1Jänner', $text) ?? $text;
        $replacements = [];
        foreach ($words as ['word' => $word, 'heard' => $heard]) {
            // "connectx" is certainly ConnectX, but "essen" is not always the city
            if (mb_strlen($word) >= 4 && preg_match('/.\p{Lu}/u', $word)) {
                $heard[] = $word;
            }
            foreach ($heard as $wrong) {
                $replacements[mb_strtolower($wrong)] = $word;
            }
        }
        if ($replacements === []) {
            return $text;
        }
        $patterns = array_map(strval(...), array_keys($replacements));
        usort($patterns, fn (string $a, string $b): int => mb_strlen($b) <=> mb_strlen($a));
        $patterns = array_map(fn (string $wrong): string => str_replace(' ', '\s+', preg_quote($wrong, '/')), $patterns);
        return preg_replace_callback(
            '/(?<![\p{L}\p{N}])(?:' . implode('|', $patterns) . ')(?![\p{L}\p{N}])/iu',
            fn (array $match): string => $replacements[mb_strtolower(preg_replace('/\s+/u', ' ', $match[0]))] ?? $match[0],
            $text,
        ) ?? $text;
    }

    private function cleanText(mixed $text): string {
        if (!is_string($text)) {
            return '';
        }
        $text = preg_replace('/[\p{C}\s]+/u', ' ', mb_scrub($text, 'UTF-8')) ?? '';
        return trim(mb_substr(trim($text), 0, self::MAX_LENGTH));
    }
}
