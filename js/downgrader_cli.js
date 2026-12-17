const fs = require('fs');
const path = require('path');

const AEP_TARGET_MARKERS = {
    '2019': 0x5D, '2020': 0x5D, '2021': 0x5D, '2022': 0x5D,
    '2023': 0x5E, '2024': 0x5F, '2025': 0x60, '2026': 0x61
};

const FFX_TARGET_MARKERS = {
    '2017': 0x55, '2018': 0x56, '2019': 0x57, '2020': 0x58, '2021': 0x59,
    '2022': 0x5D, '2023': 0x5E, '2024': 0x5F, '2025': 0x60, '2026': 0x61
};

function downgradeFile(srcPath, dstPath, targetYear) {
    if (!fs.existsSync(srcPath)) {
        return { ok: false, error: 'Source file does not exist: ' + srcPath };
    }

    const ext = path.extname(srcPath).toLowerCase();
    const isAep = ext === '.aep';
    const isFfx = ext === '.ffx';

    if (!isAep && !isFfx) {
        return { ok: false, error: 'Unsupported file extension. Only .aep and .ffx are supported.' };
    }

    const targetMarker = isAep ? AEP_TARGET_MARKERS[targetYear] : FFX_TARGET_MARKERS[targetYear];
    if (targetMarker === undefined) {
        return { ok: false, error: 'Invalid target year: ' + targetYear };
    }

    // Read source into buffer
    const buf = fs.readFileSync(srcPath);

    // Validate RIFX
    if (buf.length < 32 || buf.toString('ascii', 0, 4) !== 'RIFX') {
        return { ok: false, error: 'Not a valid Adobe RIFX binary container.' };
    }

    const formType = buf.toString('ascii', 8, 12);
    if (isAep && formType !== 'Egg!') {
        return { ok: false, error: 'Corrupt or non-standard AEP format (expected Egg!, got ' + formType + ').' };
    }
    if (isFfx && formType !== 'FaFX') {
        return { ok: false, error: 'Corrupt or non-standard FFX format (expected FaFX, got ' + formType + ').' };
    }

    // Find head chunk
    const headSearchLimit = Math.min(buf.length - 4, 1024);
    let headIdx = -1;
    for (let i = 0; i < headSearchLimit; i++) {
        if (buf[i] === 0x68 && buf[i+1] === 0x65 && buf[i+2] === 0x61 && buf[i+3] === 0x64) {
            headIdx = i;
            break;
        }
    }
    if (headIdx === -1) {
        return { ok: false, error: 'Could not locate project "head" chunk.' };
    }

    const verOffset = isAep ? headIdx + 9 : headIdx + 15;
    const origVer = buf[verOffset];

    // Clone buffer to avoid in-place corruption
    const outBuf = Buffer.from(buf);

    // Patch header
    outBuf[verOffset] = targetMarker;

    let ldtaPatched = 0;

    // Check if downgrading AEP from 2023+ (0x5E+) to 2019-2022 (0x5D)
    const isDowngradingFrom2023ToOlder = isAep && origVer >= 0x5E && targetMarker <= 0x5D;

    if (isDowngradingFrom2023ToOlder) {
        for (let i = 0; i < outBuf.length - 8; i++) {
            // "ldta" -> 0x6c, 0x64, 0x74, 0x61
            if (outBuf[i] === 0x6c && outBuf[i+1] === 0x64 && outBuf[i+2] === 0x74 && outBuf[i+3] === 0x61) {
                const sz = outBuf.readUInt32BE(i + 4);
                if (sz === 0xa4) {
                    // Check next chunk is "Utf8" (0x55, 0x74, 0x66, 0x38)
                    const utf8Pos = i + 8 + 164;
                    if (utf8Pos + 8 <= outBuf.length &&
                        outBuf[utf8Pos] === 0x55 && outBuf[utf8Pos+1] === 0x74 &&
                        outBuf[utf8Pos+2] === 0x66 && outBuf[utf8Pos+3] === 0x38) {

                        const utfLen = outBuf.readUInt32BE(utf8Pos + 4);
                        let totalUtfChunk = 8 + utfLen;
                        if (totalUtfChunk % 2 !== 0) totalUtfChunk++; // RIFX 16-bit word alignment

                        if (utf8Pos + totalUtfChunk <= outBuf.length) {
                            // Rewrite ldta length to 0x9C (156)
                            outBuf.writeUInt32BE(0x9c, i + 4);

                            // Shift Utf8 chunk 8 bytes left
                            const newUtf8Pos = i + 8 + 156;
                            outBuf.copy(outBuf, newUtf8Pos, utf8Pos, utf8Pos + totalUtfChunk);

                            // Write 8-byte JUNK chunk in the gap
                            const junkPos = newUtf8Pos + totalUtfChunk;
                            outBuf[junkPos] = 0x4a;     // 'J'
                            outBuf[junkPos+1] = 0x55;   // 'U'
                            outBuf[junkPos+2] = 0x4e;   // 'N'
                            outBuf[junkPos+3] = 0x4b;   // 'K'
                            outBuf.writeUInt32BE(0, junkPos + 4); // 0 bytes payload

                            ldtaPatched++;
                            i = junkPos + 7;
                        }
                    }
                }
            }
        }
    }

    fs.writeFileSync(dstPath, outBuf);

    return {
        ok: true,
        srcPath: srcPath,
        dstPath: dstPath,
        origVer: '0x' + origVer.toString(16).toUpperCase(),
        targetVer: '0x' + targetMarker.toString(16).toUpperCase(),
        ldtaPatched: ldtaPatched,
        size: outBuf.length
    };
}

// CLI usage: node downgrader_cli.js "<src>" "<dst>" "<targetYear>"
if (require.main === module) {
    const args = process.argv.slice(2);
    if (args.length < 3) {
        console.log(JSON.stringify({ ok: false, error: 'Usage: node downgrader_cli.js <src> <dst> <targetYear>' }));
        process.exit(1);
    }
    const res = downgradeFile(args[0], args[1], args[2]);
    console.log(JSON.stringify(res));
    process.exit(res.ok ? 0 : 1);
}

module.exports = { downgradeFile };
