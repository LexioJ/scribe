<?php
declare(strict_types=1);
const SIZES = ['config.json' => 700, 'onnx/small.onnx' => 3_000_001, 'onnx/large.onnx_data' => 300_000_000];
/** Always the same bytes, piece by piece */
function content(string $name, int $from, int $until): Generator {
    static $block = null;
    $block ??= implode('', array_map(fn (int $i): string => hash('sha512', "invented $i", true), range(0, 16383))); // 1 MB
    for ($at = $from; $at < $until;) {
        $piece = substr($block, $at % strlen($block), $until - $at);
        $at += strlen($piece);
        yield $piece;
    }
}
