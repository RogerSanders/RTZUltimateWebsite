#include "reelmagic/include/made-mouse.h"
#include "dosbox.h"
#include "cpu.h"
#include "regs.h"
#include "mem.h"
#include "logging.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace {
int width = 0, height = 0;
bool absolute = false, tracing = false, announced = false;
float target_x = 0, target_y = 0;
unsigned generation = 0, traced_generation = 0;
unsigned rejected = 0;

bool matches(PhysPt address, const unsigned char* bytes, unsigned size) {
    for (unsigned i = 0; i < size; ++i)
        if (mem_readb(address + i) != bytes[i]) return false;
    return true;
}

// Verified fingerprints from the approved Output executables. Relocated
// segment immediates are validated against DS, not against their disk values.
bool identify(PhysPt& data, unsigned& position) {
    const auto stack = SegPhys(ss) + reg_sp;
    const auto ip = mem_readw(stack), cs = mem_readw(stack + 2);
    if (ip < 10) return false;
    const PhysPt start = PhysMake(cs, ip - 10);
    static const unsigned char calls[] = {0xb8,3,0,0xcd,0x33,0xb8,0x0b,0,0xcd,0x33};
    if (!matches(start, calls, sizeof(calls))) return false;
    PhysPt query;
    if (width == 320) {
        static const unsigned char tail[] = {0x8b,0xc1,0xb1,6,0xd3,0xe2,0xd3,0xe0,0x8b,0xc8,0xc3,
            0x32,0xdb,0x33,0xc9,0x33,0xd2,0xc3};
        if (!matches(start + 10, tail, sizeof(tail))) return false;
        query = start + 28;
    } else {
        static const unsigned char clamp[] = {
            0x81,0xf9,0xff,1,0x7e,5,0xb9,0xff,1,0xeb,9,0x81,0xf9,1,0xfe,0x7d,3,0xb9,1,0xfe,
            0xd1,0xe1,0xd1,0xe1,0xd1,0xe1,0xd1,0xe1,0xd1,0xe1,0xd1,0xe1,
            0x81,0xfa,0xff,1,0x7e,5,0xba,0xff,1,0xeb,9,0x81,0xfa,1,0xfe,0x7d,3,0xba,1,0xfe,
            0xd1,0xe2,0xd1,0xe2,0xd1,0xe2,0xd1,0xe2,0xd1,0xe2,0xd1,0xe2,0xea};
        if (!matches(start + 10, clamp, sizeof(clamp))) return false;
        const PhysPt resume = PhysMake(mem_readw(start + 77), mem_readw(start + 75));
        static const unsigned char stub[] = {0xc3,0x32,0xdb,0x33,0xc9,0x33,0xd2,0xc3};
        if (!matches(resume, stub, sizeof(stub))) return false;
        query = resume + 8;
    }
    static const unsigned char prolog[] = {0x55,0x8b,0xec,0x56,0x57,0x53,0x1e,6,0xb8};
    static const unsigned char body[] = {0x8e,0xd8,0xe8,0xe6,0xfe,0x75,9,0xa1};
    static const unsigned char result[] = {0x33,0xd2,0x8b,0xcb};
    if (!matches(query, prolog, sizeof(prolog)) || !matches(query + 11, body, sizeof(body)) ||
        mem_readw(query + 21) != 0x1e8b || !matches(query + 25, result, sizeof(result))) return false;
    const auto segment = mem_readw(query + 9);
    position = mem_readw(query + 19);
    if (segment != SegValue(ds) || mem_readw(query + 23) != position + 3) return false;
    if (width == 640 ? position != 0x3dfc :
        (position != 0x3754 && position != 0x3c64 && position != 0x1ee8 && position != 0x3d8a)) return false;
    data = PhysMake(segment, position);
    return true;
}
}

void RTZMouseConfigure(const char* profile, bool trace) {
    width = !std::strcmp(profile, "made-320x200") ? 320 :
            !std::strcmp(profile, "made-640x480") ? 640 : 0;
    height = width == 320 ? 200 : width == 640 ? 480 : 0;
    absolute = announced = false;
    tracing = trace;
    generation = traced_generation = 0;
    rejected = 0;
    if (tracing) LOG_MSG("RTZ mouse configured: %dx%d", width, height);
}

void RTZMouseMotion(float x, float y, bool relative) {
    if (relative) { absolute = false; return; }
    if (!std::isfinite(x) || !std::isfinite(y)) return;
    target_x = std::max(0.0f, std::min(1.0f, x));
    target_y = std::max(0.0f, std::min(1.0f, y));
    absolute = true;
    ++generation;
}

bool RTZMouseReadMotion(short& dx, short& dy) {
    if (!width || !absolute || cpu.pmode) return false;
    PhysPt data;
    unsigned offset;
    if (!identify(data, offset)) {
        if (tracing && rejected++ < 4) {
            const auto stack = SegPhys(ss) + reg_sp;
            LOG_MSG("RTZ mouse unmatched poll: return %04x:%04x DS:%04x", mem_readw(stack+2), mem_readw(stack), SegValue(ds));
        }
        return false;
    }
    const int x = static_cast<short>(mem_readw(data)), y = static_cast<short>(mem_readw(data + 3));
    const int min_x = static_cast<short>(mem_readw(data + 5)), max_x = static_cast<short>(mem_readw(data + 7));
    const int min_y = static_cast<short>(mem_readw(data + 9)), max_y = static_cast<short>(mem_readw(data + 11));
    if (min_x < 0 || min_y < 0 || max_x >= width || max_y >= height ||
        min_x > max_x || min_y > max_y || x < min_x || x > max_x || y < min_y || y > max_y) {
        if (tracing && rejected++ < 4)
            LOG_MSG("RTZ mouse rejected bounds: current:%d,%d x:%d..%d y:%d..%d", x,y,min_x,max_x,min_y,max_y);
        return false;
    }
    const int wanted_x = std::max(min_x, std::min(max_x, int(std::lround(target_x * (width - 1)))));
    const int wanted_y = std::max(min_y, std::min(max_y, int(std::lround(target_y * (height - 1)))));
    // Multiple-of-four chunks retain MADE's fractional part and never overflow
    // its signed 16-bit shift into an 8.8 accumulator. Recheck real state at
    // every poll, including script warps/clamps; no open-loop motion tracking.
    dx = static_cast<short>(std::max(-508, std::min(508, (wanted_x - x) * 4)));
    dy = static_cast<short>(std::max(-508, std::min(508, (wanted_y - y) * 4)));
    if (!announced) {
        LOG_MSG("RTZ absolute mouse: verified MADE %dx%d, DS:%04x cursor:%04x", width, height, SegValue(ds), offset);
        announced = true;
    }
    if (tracing && (generation != traced_generation || dx || dy)) {
        LOG_MSG("RTZ mouse target:%d,%d current:%d,%d motion:%d,%d", wanted_x, wanted_y, x, y, dx, dy);
        traced_generation = generation;
    }
    return true;
}
