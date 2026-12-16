/** Result of one `test "name" { ... }` block. */
export interface TestResult {
  readonly name: string;
  readonly passed: boolean;
  readonly message?: string;
}

export interface TestRun {
  readonly results: readonly TestResult[];
  readonly output: readonly string[];
}
