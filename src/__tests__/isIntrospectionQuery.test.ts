import { getIntrospectionQuery, parse } from 'graphql';
import { describe, expect, test } from 'vitest';
import { isIntrospectionQuery } from '../isIntrospectionQuery';

// Builds a diamond-shaped fragment graph: F0 spreads F1 twice, F1 spreads F2 twice, and so on,
// bottoming out at a pure introspection leaf. Without memoizing completed fragment results, each
// level doubles the work of the level below it, so a correct implementation must resolve this in
// time roughly linear in `levels`, not exponential. The spread comes first so the whole graph is
// traversed before the remaining root fields are inspected. A direct `__schema` root field is
// included so the same document can also be sent to a live mesh: gateways that detect
// introspection from the operation body then execute it locally instead of forwarding it.
function buildDiamondFragmentQuery(levels: number, rootSelection = ''): string {
	let fragments = '';
	for (let level = 0; level < levels; level++) {
		const body =
			level + 1 === levels
				? '__schema { queryType { name } }'
				: `...F${level + 1} ...F${level + 1}`;
		fragments += `fragment F${level} on Query { ${body} }\n`;
	}
	return `query { ...F0 __schema { queryType { name } } ${rootSelection} }\n${fragments}`;
}

describe('isIntrospectionQuery', () => {
	test.each([
		[getIntrospectionQuery(), 'IntrospectionQuery'],
		['{ __schema { types { name } } }', undefined],
		['query Schema { __type(name: "Query") { name } }', 'Schema'],
		['{ schema: __schema { types { name } } type: __type(name: "Query") { name } }', undefined],
		['{ ... on Query { __schema { types { name } } } }', undefined],
		[
			'{ ...Schema ...Schema } fragment Schema on Query { ...Type } ' +
				'fragment Type on Query { __type(name: "Query") { name } }',
			undefined,
		],
		['query Schema { __schema { types { name } } } query App { hello }', 'Schema'],
	])('recognizes pure introspection: %s', (query, operationName) => {
		expect(isIntrospectionQuery(parse(query), operationName)).toBe(true);
	});

	test.each([
		['query IntrospectionQuery { hello }', 'IntrospectionQuery'],
		['query IntrospectionQuerySuffix { hello }', 'IntrospectionQuerySuffix'],
		['mutation IntrospectionQuery { login { token } }', 'IntrospectionQuery'],
		['subscription IntrospectionQuery { events }', 'IntrospectionQuery'],
		['mutation { __schema { types { name } } }', undefined],
		['# query IntrospectionQuery\n{ hello }', undefined],
		['{ hello(value: "query IntrospectionQuery") }', undefined],
		['{ __schema { types { name } } hello }', undefined],
		['{ __schema: hello }', undefined],
		['{ __typename }', undefined],
		['{ __schema { types { name } } ... on Query { hello } }', undefined],
		['{ ...App } fragment App on Query { __schema { types { name } } hello }', undefined],
		['query Schema { __schema { types { name } } } query App { hello }', 'App'],
		['query Schema { __schema { types { name } } } query App { hello }', undefined],
		['{ __schema { types { name } } }', 'Missing'],
		['{ ...Missing }', undefined],
		['{ ...Loop } fragment Loop on Query { ...Loop }', undefined],
		['{ ...A } fragment A on Query { ...B } fragment B on Query { ...A }', undefined],
		['fragment Schema on Query { __schema { types { name } } }', undefined],
	])('does not exempt application or unresolvable operations: %s', (query, operationName) => {
		expect(isIntrospectionQuery(parse(query), operationName)).toBe(false);
	});

	test.each([
		['pure introspection', '', true],
		['introspection plus an application root field', 'hello', false],
	])(
		'resolves a 30-level diamond fragment graph (%s) in linear time',
		(_label, rootSelection, expected) => {
			const document = parse(buildDiamondFragmentQuery(30, rootSelection));
			const start = performance.now();
			const result = isIntrospectionQuery(document, undefined);
			const durationMs = performance.now() - start;

			expect(result).toBe(expected);
			// An unmemoized traversal of this graph takes tens of seconds (O(2^levels)); a
			// linear traversal completes in a few milliseconds. 1000ms leaves ample margin
			// for slower CI machines while still failing on exponential blowup.
			expect(durationMs).toBeLessThan(1000);
		},
	);
});
