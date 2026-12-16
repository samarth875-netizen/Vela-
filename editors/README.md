# Editor support for Vela

## VS Code

The `vscode/` directory contains the TextMate grammar and language
configuration used by VS Code (and any editor that consumes TextMate
grammars):

- `syntaxes/vela.tmLanguage.json` - highlighting for keywords, declarations,
  types, numbers, strings (including `${...}` interpolation), comments
  (`#`, `//`, `/* ... */`) and operators.
- `language-configuration.json` - comment toggling, bracket pairs,
  auto-closing pairs and indentation rules for Python-style blocks.

To use it in VS Code, either register the files in an extension package
(`contributes.languages` + `contributes.grammars` with scope `source.vela`
and extension `.vela`), or load the grammar through a TextMate-compatible
editor.

## Zed

Zed highlights languages through tree-sitter grammars shipped in
extensions. A Vela extension would need a tree-sitter grammar generated from
the language, plus an `extension.toml` registering the language. Until then,
Zed can still edit `.vela` files with the generic plain-text/indentation
support, and the `.wakatime-project` file keeps time tracking working.
