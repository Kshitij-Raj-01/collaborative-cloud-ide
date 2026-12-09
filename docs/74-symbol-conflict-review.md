# Symbol conflict review

When a stopped runtime and the shared editor both changed a JavaScript or TypeScript file, **Compare** now shows top-level declarations changed on each side and declarations changed differently on both sides. The server parses the saved baseline, editor and runtime versions with Babel, then compares each named declaration. Imports and anonymous statements appear as **module statements**.

This is a review aid. It does not automatically combine files, resolve references, or prove that two independent changes work together. An owner must inspect all three versions and choose **Keep editor**, **Use runtime**, or **Use merged text**. Syntax error counts are shown when the parser can recover. Unsupported files use the existing text comparison.

The review is calculated after the existing generation and revision checks and only for a workspace owner. The server never executes source code during this analysis.
