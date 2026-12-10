/*
Copyright 2026 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
*/

import { getOperationAST, Kind, type DocumentNode, type SelectionSetNode } from 'graphql';

export function isIntrospectionQuery(
	document: DocumentNode,
	operationName?: string | null,
): boolean {
	const operation = getOperationAST(document, operationName);
	if (!operation || operation.operation !== 'query') {
		return false;
	}

	const fragments = new Map(
		document.definitions
			.filter(definition => definition.kind === Kind.FRAGMENT_DEFINITION)
			.map(fragment => [fragment.name.value, fragment]),
	);
	const visiting = new Set<string>();
	// Memoizes each fragment's result so a fragment referenced from multiple places
	// (e.g. a diamond-shaped fragment graph) is only inspected once, keeping traversal
	// linear in the number of fragments instead of exponential in the reference depth.
	const resolved = new Map<string, boolean>();

	function inspect(selectionSet: SelectionSetNode): boolean {
		return (
			selectionSet.selections.length > 0 &&
			selectionSet.selections.every(selection => {
				if (selection.kind === Kind.FIELD) {
					return selection.name.value === '__schema' || selection.name.value === '__type';
				}
				if (selection.kind === Kind.INLINE_FRAGMENT) {
					return inspect(selection.selectionSet);
				}

				return inspectFragment(selection.name.value);
			})
		);
	}

	function inspectFragment(name: string): boolean {
		const cached = resolved.get(name);
		if (cached !== undefined) {
			return cached;
		}
		const fragment = fragments.get(name);
		if (!fragment || visiting.has(name)) {
			return false;
		}
		visiting.add(name);
		const result = inspect(fragment.selectionSet);
		visiting.delete(name);
		resolved.set(name, result);
		return result;
	}

	return inspect(operation.selectionSet);
}
