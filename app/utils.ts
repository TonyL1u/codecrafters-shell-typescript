import * as fs from 'node:fs';
import * as path from 'node:path';

export const getInternalExecutable = (input: string) => {
	const firstChar = input[0];
	let name = input;
	// handle quoted command name
	if (firstChar === '"' || firstChar === "'") {
		const [, matched] =
			input.match(
				new RegExp(`${firstChar}([^${firstChar}]*)${firstChar}\\s*`)
			) || [];
		name = matched;
	} else {
		[name] = input.split(' ');
	}

	return (process.env.PATH?.split(':') || []).find((dir) => {
		const bin = path.resolve(dir, name);
		let canExecute = true;
		try {
			fs.accessSync(bin, fs.constants.X_OK);
		} catch (error) {
			canExecute = false;
		}

		return canExecute && fs.existsSync(bin);
	});
};

export const findLongestCommonPrefix = (strArr: string[]) => {
	let result = '';
	// start loop from the shortest string
	const length = Math.min(...strArr.map((str) => str.length));
	for (let i = 0; i < length; i++) {
		const charSet = new Set(strArr.map((str) => str[i]));
		if (charSet.size === 1) {
			result += [...charSet][0];
		} else {
			break;
		}
	}

	return result;
};

const ESCAPE_CHARACTER_MAP: Record<string, string> = {
	n: 'n',
	// t: '\t',
	// r: '\r',
	'\\': '\\',
	"'": "'",
	'"': '"',
	' ': ' '
	// b: '\b',
	// f: '\f'
};

export const resolveArgs = (input: string) => {
	let result = '';
	let insideSingleQuote = false;
	let insideDoubleQuote = false;
	let escapeNext = false;
	for (let i = 0; i < input.length; i++) {
		const char = input[i];
		const escapeChar = ESCAPE_CHARACTER_MAP[char];

		if (escapeNext) {
			if (!escapeChar || insideSingleQuote) {
				result += char;
			} else {
				result = `${result.slice(0, -1)}${escapeChar}`;
			}
			escapeNext = false;
		} else if (char === '"' && !insideDoubleQuote && !insideSingleQuote) {
			insideDoubleQuote = true;
		} else if (char === '"' && insideDoubleQuote) {
			insideDoubleQuote = false;
		} else if (char === "'" && !insideSingleQuote && !insideDoubleQuote) {
			insideSingleQuote = true;
		} else if (char === "'" && insideSingleQuote) {
			insideSingleQuote = false;
		} else if (char === '\\' && !escapeNext) {
			result += char;
			escapeNext = true;
		} else if (
			insideDoubleQuote ||
			insideSingleQuote ||
			char !== ' ' ||
			result.at(-1) !== ' '
		) {
			result += char;
		}
	}

	return result;
};

export const resolveRedirectSymbol = (input: string) => {
	let result = '';
	const regex = /(2>>|1>>|>>|2>|1>|>)[ \t]*([^\s]+)/g;
	const redirectTunnels = {
		stdout: [],
		stderr: []
	} as Record<'stdout' | 'stderr', { source: string; write?: boolean }[]>;

	let match;
	let lastSegmentEndIndex = 0;
	while ((match = regex.exec(input)) !== null) {
		const { index } = match;
		const [part, key, source] = match;
		if (key === '2>') {
			redirectTunnels.stderr.push({ source, write: true });
		}
		if (key === '2>>') {
			redirectTunnels.stderr.push({ source });
		}
		if (key === '>' || key === '1>') {
			redirectTunnels.stdout.push({ source, write: true });
		}
		if (key === '>>' || key === '1>>') {
			redirectTunnels.stdout.push({ source });
		}

		result += input.slice(lastSegmentEndIndex, index - 1);
		lastSegmentEndIndex = part.length + index;
	}

	return { result, redirectTunnels };
};
