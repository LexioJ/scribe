<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use DOMDocument;
use DOMElement;
use DOMXPath;
use InvalidArgumentException;
use ZipArchive;

/**
 * Reads and fills {{placeholders}} in Word documents (.docx).
 *
 * Everything else in the document stays as it is, so fonts, logos, headers and
 * footers come from the organisation's own template.
 */
class WordTemplate {
    private const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    /** Name, optionally followed by an instruction for the AI */
    private const PLACEHOLDER = '/\{\{\s*([^{}:]+?)\s*(?::\s*([^{}]*?)\s*)?\}\}/u';
    private const TEXT_PARTS = '#^word/(document|header\d*|footer\d*)\.xml$#';
    private const MAX_UNPACKED_BYTES = 50_000_000;

    /**
     * @param string $docx File content
     * @return list<array{name: string, instruction: string}> In reading order, each name once
     * @throws InvalidArgumentException If this is not a usable Word document
     */
    public function placeholders(string $docx): array {
        $found = [];
        $this->process($docx, function (DOMElement $paragraph) use (&$found): void {
            preg_match_all(self::PLACEHOLDER, $this->text($paragraph), $matches, PREG_SET_ORDER);
            foreach ($matches as $match) {
                $key = mb_strtolower($match[1]);
                $found[$key] ??= ['name' => $match[1], 'instruction' => ''];
                $found[$key]['instruction'] = $found[$key]['instruction'] ?: ($match[2] ?? '');
            }
        });
        return array_values($found);
    }

    /**
     * @param array<string, string> $values Text by placeholder name; missing ones become empty
     * @return string Content of the filled document
     * @throws InvalidArgumentException If this is not a usable Word document
     */
    public function fill(string $docx, array $values): string {
        $byName = [];
        foreach ($values as $name => $value) {
            $byName[mb_strtolower((string)$name)] = $this->cleanText($value);
        }
        return $this->process($docx, function (DOMElement $paragraph) use ($byName): void {
            $text = trim($this->text($paragraph));
            if (preg_match(self::PLACEHOLDER, $text, $match) && $match[0] === $text) {
                $this->fillParagraph($paragraph, $byName[mb_strtolower($match[1])] ?? '');
            } else {
                $this->fillInline($paragraph, $byName);
            }
        });
    }

    /**
     * Run a callback on every paragraph and return the resulting file.
     *
     * @param callable(DOMElement): void $visit
     */
    private function process(string $docx, callable $visit): string {
        $path = tempnam(sys_get_temp_dir(), 'scribe');
        if ($path === false) {
            throw new \RuntimeException('Could not create a temporary file');
        }
        $zip = new ZipArchive();
        $isOpen = false;
        try {
            file_put_contents($path, $docx);
            $isOpen = $zip->open($path) === true;
            if (!$isOpen || $zip->locateName('word/document.xml') === false) {
                throw new InvalidArgumentException('Not a Word document');
            }
            $parts = $this->checkedParts($zip);
            // Headers come first on paper, the main text matters most: read it first
            usort($parts, static fn (string $a, string $b): int
                => [$a !== 'word/document.xml', $a] <=> [$b !== 'word/document.xml', $b]);
            foreach ($parts as $part) {
                $xml = $this->parse((string)$zip->getFromName($part));
                $paragraphs = iterator_to_array((new DOMXPath($xml))->query('//*[local-name()="p" and namespace-uri()="' . self::NS . '"]'));
                array_walk($paragraphs, static fn (DOMElement $paragraph) => $visit($paragraph));
                $zip->addFromString($part, (string)$xml->saveXML());
            }
            $zip->close();
            $isOpen = false;
            return (string)file_get_contents($path);
        } finally {
            if ($isOpen) {
                $zip->close();
            }
            @unlink($path);
        }
    }

    /** @return list<string> Names of the parts that contain text */
    private function checkedParts(ZipArchive $zip): array {
        $parts = [];
        $size = 0;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $entry = $zip->statIndex($i);
            $size += $entry['size'];
            if (str_contains(strtolower($entry['name']), 'vbaproject')) {
                throw new InvalidArgumentException('Documents with macros are not allowed');
            }
            if (preg_match(self::TEXT_PARTS, $entry['name'])) {
                $parts[] = $entry['name'];
            }
        }
        if ($size > self::MAX_UNPACKED_BYTES) {
            throw new InvalidArgumentException('The document is too large');
        }
        return $parts;
    }

    private function parse(string $content): DOMDocument {
        $xml = new DOMDocument();
        // Word never writes a DOCTYPE; one could pull in other files
        // The second look finds it in other encodings, where the first one sees no such word.
        if (stripos($content, '<!DOCTYPE') !== false || !@$xml->loadXML($content, LIBXML_NONET) || $xml->doctype !== null) {
            throw new InvalidArgumentException('The document is damaged');
        }
        return $xml;
    }

    /** @return list<DOMElement> Text nodes of this paragraph, without those of nested text boxes */
    private function textNodes(DOMElement $paragraph): array {
        $nodes = [];
        foreach ($paragraph->getElementsByTagNameNS(self::NS, 't') as $node) {
            for ($parent = $node->parentNode; $parent->localName !== 'p' || $parent->namespaceURI !== self::NS; $parent = $parent->parentNode);
            if ($parent->isSameNode($paragraph)) {
                $nodes[] = $node;
            }
        }
        return $nodes;
    }

    private function text(DOMElement $paragraph): string {
        return implode('', array_map(static fn (DOMElement $node): string => $node->textContent, $this->textNodes($paragraph)));
    }

    /** One paragraph per line, so a bullet point becomes a list */
    private function fillParagraph(DOMElement $paragraph, string $value): void {
        $lines = array_values(array_filter(explode("\n", $value), static fn (string $line): bool => trim($line) !== '')) ?: [''];
        foreach (array_slice($lines, 0, -1) as $line) {
            $copy = $paragraph->cloneNode(true);
            $paragraph->parentNode->insertBefore($copy, $paragraph);
            $this->setText($this->textNodes($copy), $line);
        }
        $this->setText($this->textNodes($paragraph), $lines[count($lines) - 1]);
    }

    /** @param list<DOMElement> $nodes The text goes into the first one and gets its formatting */
    private function setText(array $nodes, string $text): void {
        foreach ($nodes as $i => $node) {
            $this->setNodeText($node, $i === 0 ? $text : '');
        }
    }

    /** @param array<string, string> $byName */
    private function fillInline(DOMElement $paragraph, array $byName): void {
        $nodes = $this->textNodes($paragraph);
        preg_match_all(self::PLACEHOLDER, $this->text($paragraph), $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
        // From the end, so earlier offsets stay valid. Word often splits
        // "{{Titel}}" into several nodes; the first one takes the value.
        foreach (array_reverse($matches) as $match) {
            [$raw, $start] = $match[0];
            $end = $start + strlen($raw);
            $value = $byName[mb_strtolower($match[1][0])] ?? '';
            $offset = 0;
            $isInserted = false;
            foreach ($nodes as $node) {
                $content = $node->textContent;
                $from = max(0, $start - $offset);
                $to = min(strlen($content), $end - $offset);
                $offset += strlen($content);
                if ($from >= $to) {
                    continue;
                }
                $this->setNodeText($node, substr($content, 0, $from) . ($isInserted ? '' : $value) . substr($content, $to));
                $isInserted = true;
            }
        }
        foreach ($nodes as $node) {
            $this->breakLines($node);
        }
    }

    private function setNodeText(DOMElement $node, string $text): void {
        $node->textContent = $text;
        $node->setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    }

    /** Word shows "\n" as a space; a line break is an element of its own */
    private function breakLines(DOMElement $node): void {
        $lines = explode("\n", $node->textContent);
        if (count($lines) < 2) {
            return;
        }
        $this->setNodeText($node, array_pop($lines));
        foreach ($lines as $line) {
            $before = $node->cloneNode();
            $this->setNodeText($before, $line);
            $node->parentNode->insertBefore($before, $node);
            $node->parentNode->insertBefore($node->ownerDocument->createElementNS(self::NS, 'w:br'), $node);
        }
    }

    /** Remove characters that are not allowed in XML */
    private function cleanText(string $text): string {
        $text = str_replace(["\r\n", "\r"], "\n", mb_scrub($text, 'UTF-8'));
        return (string)preg_replace('/[^\x{9}\x{A}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', $text);
    }
}
