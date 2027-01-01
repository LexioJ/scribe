<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

/**
 * Who is spoken to by name in a speech: "Anna, kannst du …", "Was meinst du, Ben?", "Danke, Clara." Not who is spoken about.
 *
 * The same rules as in src/utils/spokenTo.js, where they are explained; both have to pass tests/spokenTo.json.
 */
class SpokenTo {
    private const TITLE = '(?:(?:frau|herrn?|mrs?\.?|ms\.?|miss)\s+)?(?:(?:dr\.?|doktor|prof\.?|professor)\s+)?';
    private const GREETS = '/(?:^|[.!?…–,;:]\s*)(?:(?:ja|nein|na|gut|okay|ok|ach|oh|so|und|yes|no|well|and|right)[,.]?\s+)*(?:danke(?: (?:dir|ihnen|schön|sehr|euch))*|vielen dank|dank dir|bitte|hallo|hi|hey|servus|grüß (?:dich|gott|sie)|guten (?:morgen|tag|abend)|morgen|du|sie|gell|geh|komm|sag(?:en sie)?(?: mal| einmal)?|schau(?:en sie)?(?: mal| einmal)?|hör(?:en sie)? (?:mal|einmal|zu)|entschuldigung|entschuldige|sorry|thanks|thank you|cheers|hello|good (?:morning|afternoon|evening)|morning|please|oi|come on|listen|look|bless you|well done|bravo|genau|richtig|stimmt|exactly|liebe[r]?|dear)$/iuD';
    private const ASKS = '/^\s+(?:(?:kannst|könntest|magst|willst|würdest|hast|bist|machst|nimmst|schickst|weißt|meinst|siehst|hättest|wärst|übernimmst|\p{L}{2,}st) du|(?:können|könnten|würden|möchten|haben|wollen|mögen) sie|(?:can|could|will|would|do|did|are|have|what about|how about) you)(?!\p{L})/iu';
    private const IS_ABOUT = '/^,\s*(?:also|nämlich|unsere?r?|meine?|our|my|the one)(?!\p{L})|^,\s*(?:der|die|das|dem|den|dessen|deren|who|whose|he|she|his|her)\s+(?!(?:sache|frage|idee|punkt|zahlen|liste)(?!\p{L}))/iu';
    private const TO_YOU = '/(?<!\p{L})(?:du|dir|dich|dein\p{L}*|you|your|yours|ihnen|ihre?[nmrs]?|sie)(?!\p{L})/iu';
    private const IS_WHO = '/(?<!\p{L})(?:mein|dein|sein|ihr|unser|euer|eur|der|die|den|dem|das|ein|my|your|his|her|our|their|the|a|an)(?:e[rnms]?)? (?:\p{L}+ )?(?:tochter|sohn|mutter|vater|mama|papa|schwester|bruder|frau|mann|freund(?:in)?|kollege|kollegin|chef(?:in)?|nachbar(?:in)?|cousine?|onkel|tante|oma|opa|partner(?:in)?|assistent(?:in)?|praktikant(?:in)?|lehrling|obmann|obfrau|vorsitzende[rn]?|\p{L}*leiter(?:in)?|daughter|son|mother|father|mum|mom|dad|sister|brother|wife|husband|friend|colleague|boss|neighbou?r|partner|assistant|intern|manager|chair),\s*$/iuD';
    private const BEGINS_WITH_WHO = '/(?:^|[.!?…:]\s+)(?:(?:und|aber|and|but) )?(?:mein|dein|sein|ihr|unser|euer|eur|der|die|den|dem|das|ein|my|your|his|her|our|their|the|a|an)(?:e[rnms]?)? (?:\p{L}+ )?\p{L}+,\s*$/iuD';
    private const GOES_ON_ABOUT = '/^,\s*(?:ist|war|hat|hatte|wird|will|muss|soll|darf|mag|is|was|has|had|\p{Ll}{2,}(?:t|te|s|ed))(?!\p{L})(?! (?:du|ihr|you)(?!\p{L}))/u';
    private const AS_ALWAYS = '/(?<!\p{L})(?:wie|as) (?:immer|üblich|gewohnt|gehabt|always|usual),\s*$/iuD';
    private const ONLY_ASKS = '/^,\s*(?:oder|nicht|nicht wahr|glaub[e]? ich|denk[e]? ich|or|right|i (?:think|guess))\s*(?:$|[.!?…])/iu';
    private const LINKS = '/(?<!\p{L})(?:und|oder|sowie|mit|and|or|with|plus)\s*$/iuD';
    private const WORDS = 'mai may april june august summer autumn rosa rose violet lily daisy iris ivy olive heather holly amber ruby pearl crystal jade coral ginger sage basil ernst frank christian wolf will mark art bill grant hope grace faith joy dawn eve chance chase rich miles dale glen cliff ray gene guy max dean earl duke king prince hunter mason harmony melody penny robin sandy angel georgia florence paris sydney chelsea jordan china india austin dallas';
    private const THANKS = '/(?:^|[^\p{L}])(?:danke(?: (?:dir|ihnen|schön|sehr|euch))*|vielen dank|dank dir|hallo|hi|hey|servus|guten (?:morgen|tag|abend)|thanks|thank you|cheers|hello|good (?:morning|afternoon|evening)),?$/iuD';
    private const SAYS_YOU = '/(?<!\p{L})(?:du|dir|dich|dein\p{L}*|you|your|yours|ihnen)(?!\p{L})/iu';
    private const QUOTES = [['„', '“'], ['“', '”'], ['«', '»'], ['"', '"']];

    /**
     * Whom a speech mentions: everybody only the first time.
     *
     * @param list<string> $paragraphs of one section
     * @param list<string> $people everybody who takes part, also without an account
     * @return list<list<array{index: int, length: int, person: string}>> for each paragraph, counted in bytes
     */
    public function listMentioned(#[\SensitiveParameter] array $paragraphs, string $speaker, array $people): array {
        $known = [];
        $mentioned = [];
        foreach ($paragraphs as $text) {
            $new = [];
            foreach ($this->find($text, $speaker, $people) as $found) {
                if (!in_array($found['person'], $known, true)) {
                    $known[] = $found['person'];
                    $new[] = $found;
                }
            }
            $mentioned[] = $new;
        }
        return $mentioned;
    }

    /**
     * @param list<string> $people
     * @return list<array{index: int, length: int, person: string}> places of the names in bytes, without "Frau"
     */
    public function find(#[\SensitiveParameter] string $text, string $speaker, array $people): array {
        $forms = $this->listForms($people);
        if ($forms === []) {
            return [];
        }
        // PHP makes numbers of keys that look like one
        $names = array_map(strval(...), array_keys($forms));
        usort($names, fn (string $a, string $b): int => mb_strlen($b) <=> mb_strlen($a));
        $names = implode('|', array_map(fn (string $name): string => preg_quote($name, '/'), $names));
        $found = [];
        preg_match_all('/(?<![\p{L}\p{N}@])(' . self::TITLE . ')(' . $names . ')(?![\p{L}\p{N}\'’])/iu', $text, $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
        foreach ($matches as [[$whole, $at], [$title], [$name, $index]]) {
            $meant = $forms[mb_strtolower($name)] ?? [];
            // A surname alone may be a word or a company
            $meant = array_values(array_filter($meant, fn (string $person): bool => $this->isCalled($name, $person, $title !== '')));
            if (count($meant) > 1) {
                // One of two Annas means the other one
                $meant = array_values(array_filter($meant, fn (string $person): bool => $person !== $speaker));
            }
            if (count($meant) === 1 && $meant[0] !== $speaker && preg_match('/^\p{Lu}/u', $name)
                && $this->isSpokenTo(substr($text, 0, $at), substr($text, $at + strlen($whole)), $names,
                    $title === '' && in_array(mb_strtolower($name), explode(' ', self::WORDS), true))) {
                $found[] = ['index' => $index, 'length' => strlen($name), 'person' => $meant[0]];
            }
        }
        return $found;
    }

    private function isSpokenTo(#[\SensitiveParameter] string $before, #[\SensitiveParameter] string $after, string $names, bool $isWord): bool {
        foreach (self::QUOTES as [$open, $shut]) {
            $from = strrpos($before, $open);
            if ($from !== false && strpos($before, $shut, $from + strlen($open)) === false) {
                return false;
            }
        }
        $starts = preg_match('/(?:^|[.!?…:]\s+|[–-]\s+)$/uD', $before) === 1;
        $ends = preg_match('/^\s*(?:$|[.!?…])/uD', $after) === 1;
        $isBehindComma = preg_match('/,\s*$/uD', $before) === 1;
        $hasComma = str_starts_with($after, ',');
        $beginsWithName = '/^(?:' . self::TITLE . ')(?:' . $names . ')(?![\p{L}\p{N}])/iu';
        $isInList = preg_match(self::LINKS, $before)
            || (preg_match('/^\s*(?:und|oder|and|or)\s+/iu', $after, $link) && preg_match($beginsWithName, substr($after, strlen($link[0]))))
            || ($hasComma && preg_match($beginsWithName, preg_replace('/^,\s*/u', '', $after) ?? ''))
            || ($isBehindComma && preg_match('/(?<![\p{L}\p{N}])(?:' . $names . ')\s*,?\s*$/iuD', $before));
        $isAbout = preg_match(self::IS_WHO, $before) || preg_match(self::AS_ALWAYS, $before) || ($starts && preg_match(self::ONLY_ASKS, $after))
            || (preg_match(self::BEGINS_WITH_WHO, $before) && preg_match(self::GOES_ON_ABOUT, $after));
        if ($isInList || $isAbout) {
            return false;
        }
        $asks = preg_match(self::ASKS, $after) === 1;
        if ($isWord && !$asks && !preg_match(self::THANKS, rtrim($before))) {
            $sentences = preg_split('/[.!?…]/u', $before) ?: [''];
            if (!preg_match(self::SAYS_YOU, end($sentences) . ' ' . (preg_split('/[.!?…]/u', $after)[0] ?? ''))) {
                return false;
            }
        }
        if (preg_match(self::GREETS, rtrim($before)) && ($ends || $hasComma || $asks || preg_match('/^\s*[–-]/u', $after))) {
            return true;
        }
        if (($starts || $isBehindComma) && $asks) {
            return true;
        }
        if ($starts && $hasComma) {
            return !preg_match(self::IS_ABOUT, $after) || preg_match(self::TO_YOU, preg_split('/[.!?…]/u', $after)[0] ?? '') === 1;
        }
        if ($starts && $ends) {
            return trim($before) === '' && preg_match('/^\s*[!?]/u', $after) === 1;
        }
        return $isBehindComma && ($ends || $hasComma);
    }

    private function plainName(string $name): string {
        return trim(preg_replace(['/\s*\([^)]*\)\s*$/uD', '/^([^,]+),\s*(.+)$/uD', '/^(?:\p{L}+\.\s*)+(?=\p{L})/u'], ['', '$2 $1', ''], $name) ?? $name);
    }

    /** By the whole name, with "Frau" also by the last one, otherwise by the first one */
    private function isCalled(string $name, string $person, bool $hasTitle): bool {
        $plain = $this->plainName($person);
        $words = $this->words($plain);
        return in_array(mb_strtolower($name), [mb_strtolower($plain), mb_strtolower($words[$hasTitle ? count($words) - 1 : 0])], true);
    }

    /** @return non-empty-list<string> */
    private function words(string $name): array {
        return preg_split('/\s+/u', $name) ?: [$name];
    }

    /** @return array<string, list<string>> who can be called like this */
    private function listForms(array $people): array {
        $forms = [];
        foreach ($people as $person) {
            $words = $this->words($this->plainName($person));
            foreach ([implode(' ', $words), $words[0], $words[count($words) - 1]] as $form) {
                $key = mb_strtolower($form);
                if ($key !== '' && !in_array($person, $forms[$key] ?? [], true)) {
                    $forms[$key][] = $person;
                }
            }
        }
        return $forms;
    }
}
