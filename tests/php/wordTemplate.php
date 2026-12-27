<?php
/** Run with: php tests/php/wordTemplate.php */
declare(strict_types=1);

require __DIR__ . '/../../lib/Service/WordTemplate.php';

use OCA\Scribe\Service\WordTemplate;

function docx(string $body, array $more = []): string {
    $path = tempnam(sys_get_temp_dir(), 'test');
    $zip = new ZipArchive();
    $zip->open($path, ZipArchive::OVERWRITE);
    $wrap = static fn (string $tag, string $xml): string
        => "<w:$tag xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">$xml</w:$tag>";
    $zip->addFromString('word/document.xml', str_starts_with($body, '<!') ? $body : $wrap('document', "<w:body>$body</w:body>"));
    foreach ($more as $name => $xml) {
        $zip->addFromString($name, $wrap('hdr', $xml));
    }
    $zip->close();
    $content = file_get_contents($path);
    unlink($path);
    return $content;
}
function part(string $docx, string $name = 'word/document.xml'): string {
    $path = tempnam(sys_get_temp_dir(), 'test');
    file_put_contents($path, $docx);
    $zip = new ZipArchive();
    $zip->open($path);
    $xml = $zip->getFromName($name);
    unlink($path);
    return $xml;
}
function p(string ...$runs): string {
    return '<w:p>' . implode('', array_map(static fn (string $text): string => "<w:r><w:t>$text</w:t></w:r>", $runs)) . '</w:p>';
}
function texts(string $xml): array {
    return array_map(static fn (string $p): string => html_entity_decode(strip_tags(str_replace('<w:br/>', '|', $p))),
        preg_match_all('#<w:p>.*?</w:p>#s', $xml, $m) ? $m[0] : []);
}
function same(mixed $expected, mixed $actual, string $what): void {
    if ($expected !== $actual) {
        echo "FAIL $what\n  expected ", json_encode($expected, JSON_UNESCAPED_UNICODE), "\n  got      ", json_encode($actual, JSON_UNESCAPED_UNICODE), "\n";
        exit(1);
    }
    echo "ok   $what\n";
}
function refused(string $docx, string $what): void {
    try {
        (new WordTemplate())->placeholders($docx);
    } catch (InvalidArgumentException) {
        echo "ok   $what\n";
        return;
    }
    echo "FAIL $what\n";
    exit(1);
}

$word = new WordTemplate();

same([['name' => 'Titel', 'instruction' => ''], ['name' => 'Offene Punkte', 'instruction' => 'Was blieb offen?']],
    $word->placeholders(docx(p('{', '{Ti', 'tel}}') . p('{{Offene Punkte: Was blieb offen?}}') . p('{{titel}}'))),
    'finds placeholders, also when Word split them');
same(['Name'], array_column($word->placeholders(docx(p('leer'), ['word/header1.xml' => p('{{Name}}')])), 'name'), 'reads headers');

$filled = $word->fill(docx(p('Am {', '{Datum}', '} über {{Titel}}, Ende')), ['datum' => '24. Dezember', 'Titel' => 'Öl & <Gas>']);
same(['Am 24. Dezember über Öl & <Gas>, Ende'], texts(part($filled)), 'fills inside a sentence and escapes markup');
same(['Eins', 'Zwei', 'Ende'], texts(part($word->fill(docx(p('{{Aufgaben}}') . p('Ende')), ['Aufgaben' => "Eins\n\nZwei\n"]))), 'repeats the paragraph for every line');
same(['Von: Anna|Ben'], texts(part($word->fill(docx(p('Von: {{Wer}}')), ['Wer' => "Anna\nBen"]))), 'breaks lines inside a sentence');
same(['', 'x'], texts(part($word->fill(docx(p('{{Fehlt}}') . p('x')), []))), 'leaves missing values empty');
same(['{{Titel}}'], texts(part($word->fill(docx(p('{{A}}')), ['A' => '{{Titel}}', 'Titel' => 'nein']))), 'does not fill placeholders inside values');
same(['ab'], texts(part($word->fill(docx(p('{{A}}')), ['A' => "a\x00\x0Bb"]))), 'removes characters XML does not allow');
same(['Kopf X'], texts(part($word->fill(docx(p('a'), ['word/header1.xml' => p('Kopf {{T}}')]), ['T' => 'X']), 'word/header1.xml')), 'fills headers');

// The browser knows all of these, see placeholderKind() in src/utils/minutes.js
foreach (['de' => ['Zusammenfassung', 'Beschlüsse', 'Aufgaben', 'Offene Punkte', 'Notizen'], 'en' => ['Summary', 'Decisions', 'Tasks', 'Open points', 'Notes']] as $language => $sections) {
    $example = (string)file_get_contents(__DIR__ . "/../../resources/templates/$language/meeting.docx");
    $found = $word->placeholders($example);
    same($sections, array_slice(array_column($found, 'name'), -5), "the example for meetings has a section for everything in the overview of a call ($language)");
    same('', end($found)['instruction'], "and the AI is not asked for the notes ($language)");
    $values = array_fill_keys($sections, "Eins\nZwei");
    same(5, substr_count(implode('|', texts(part($word->fill($example, $values)))), 'Eins|Zwei'), "fills all of them ($language)");
}

refused('kein Zip', 'refuses other files');
refused(docx('<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><x>&a;</x>'), 'refuses a DOCTYPE');
$wide = docx(p('a'));
file_put_contents($path = tempnam(sys_get_temp_dir(), 'test'), $wide);
$zip = new ZipArchive();
$zip->open($path);
$zip->addFromString('word/document.xml', mb_convert_encoding('<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>', 'UTF-16', 'UTF-8'));
$zip->close();
$wide = (string)file_get_contents($path);
unlink($path);
refused($wide, 'refuses a DOCTYPE in another encoding');
refused(docx(p('a'), ['word/vbaProject.bin' => '']), 'refuses macros');
echo "All good\n";
