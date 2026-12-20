// Classic DOSBox bridge to the same bundled Munt used by DOSBox-X.
// Single-threaded rendering follows the emulated mixer clock, never host time.
#include "dosbox.h"
#include "midi.h"
#include "mixer.h"
#include "control.h"
#include "setup.h"
#include <algorithm>
#include <cstring>
#include <memory>
#include <string>
#define MT32EMU_API_TYPE 3
#define MT32EMU_EXPORTS_TYPE 1
#include <mt32emu.h>

namespace {
class MT32Handler : public MidiHandler {
    std::unique_ptr<MT32Emu::Service> synth;
    MixerChannel *channel = nullptr;
    static MT32Handler *active;

    static void render(Bitu frames) {
        // Classic's shared MixTemp is measured in bytes, not stereo frames.
        const Bitu capacity = sizeof(MixTemp) / (2 * sizeof(Bit16s));
        while (frames && active && active->synth) {
            const Bitu count = std::min(frames, capacity);
            auto *pcm = reinterpret_cast<Bit16s *>(MixTemp);
            active->synth->renderBit16s(pcm, static_cast<MT32Emu::uint32_t>(count));
            active->channel->AddSamples_s16(count, pcm);
            frames -= count;
        }
    }
public:
    const char *GetName() override { return "mt32"; }
    bool Open(const char *) override {
        Close();
        auto *cfg = static_cast<Section_prop *>(control->GetSection("midi"));
        synth.reset(new MT32Emu::Service());
        synth->createContext();
        std::string directory = cfg->Get_string("mt32.romdir");
        if (directory.empty()) directory = ".";
        std::replace(directory.begin(), directory.end(), '\\', '/');
        if (directory.back() != '/') directory += '/';
        const std::string model = cfg->Get_string("mt32.model");
        const char *prefixes[] = {"CM32L", "MT32"};
        bool loaded = false;
        for (const char *prefix : prefixes) {
            if ((model == "mt32" && std::strcmp(prefix,"MT32")) ||
                (model == "cm32l" && std::strcmp(prefix,"CM32L"))) continue;
            const std::string controlRom = directory + prefix + "_CONTROL.ROM";
            const std::string pcmRom = directory + prefix + "_PCM.ROM";
            if (synth->addROMFile(controlRom.c_str()) != MT32EMU_RC_ADDED_CONTROL_ROM ||
                synth->addROMFile(pcmRom.c_str()) != MT32EMU_RC_ADDED_PCM_ROM) {
                // Do not mix one model's control ROM with another model's PCM.
                synth->createContext();
                continue;
            }
            LOG_MSG("MT32: Found ROM pair in %s: %s_CONTROL.ROM and %s_PCM.ROM",
                    directory.c_str(), prefix, prefix);
            loaded = true;
            break;
        }
        if (!loaded) { LOG_MSG("MT32: failed to locate ROM pair in %s",directory.c_str()); synth.reset(); return false; }
        const int rate = cfg->Get_int("mt32.rate");
        synth->setPartialCount(cfg->Get_int("mt32.partials"));
        synth->setAnalogOutputMode(static_cast<MT32Emu::AnalogOutputMode>(cfg->Get_int("mt32.analog")));
        synth->setStereoOutputSampleRate(rate);
        synth->setSamplerateConversionQuality(static_cast<MT32Emu::SamplerateConversionQuality>(cfg->Get_int("mt32.src.quality")));
        if (synth->openSynth() != MT32EMU_RC_OK) {
            LOG_MSG("MT32: Error initialising emulation"); synth.reset(); return false;
        }
        synth->setOutputGain(0.01f * cfg->Get_int("mt32.output.gain"));
        synth->setReverbOutputGain(0.01f * cfg->Get_int("mt32.reverb.output.gain"));
        synth->setDACInputMode(static_cast<MT32Emu::DACInputMode>(cfg->Get_int("mt32.dac")));
        synth->setReversedStereoEnabled(cfg->Get_bool("mt32.reverse.stereo"));
        synth->setNiceAmpRampEnabled(cfg->Get_bool("mt32.niceampramp"));
        synth->setNicePanningEnabled(true);
        synth->setNicePartialMixingEnabled(true);
        synth->setMIDIDelayMode(MT32Emu::MIDIDelayMode_IMMEDIATE);
        LOG_MSG("MT32: Staging-compatible handling: nicepanning=%d nicepartialmixing=%d mididelay=%s",
                int(synth->isNicePanningEnabled()), int(synth->isNicePartialMixingEnabled()),
                synth->getMIDIDelayMode() == MT32Emu::MIDIDelayMode_IMMEDIATE ? "immediate" : "delayed");
        channel = MIXER_AddChannel(render, rate, "MT32");
        active = this;
        channel->Enable(true);
        return true;
    }
    void Close() override {
        if (channel) { channel->Enable(false); MIXER_DelChannel(channel); channel = nullptr; }
        if (active == this) active = nullptr;
        if (synth) { synth->closeSynth(); synth.reset(); }
    }
    void PlayMsg(Bit8u *message) override {
        if (!synth) return;
        // MIDI real-time messages have one byte; don't read four unconditionally.
        const unsigned status = message[0];
        const unsigned count = status >= 0xf4 ? 1 :
            (status == 0xf1 || status == 0xf3 || (status & 0xe0) == 0xc0) ? 2 : 3;
        MT32Emu::uint32_t packed = 0;
        for (unsigned i = 0; i < count; ++i) packed |= MT32Emu::uint32_t(message[i]) << (i * 8);
        synth->playMsg(packed);
    }
    void PlaySysex(Bit8u *message, Bitu length) override {
        if (synth) synth->playSysex(message, static_cast<MT32Emu::uint32_t>(length));
    }
};
MT32Handler *MT32Handler::active = nullptr;
}

void RTZMT32Register() { static MT32Handler handler; }

void RTZMT32AddConfig(Section_prop *section) {
    section->Add_string("mt32.romdir",Property::Changeable::WhenIdle,"MT32");
    section->Add_string("mt32.model",Property::Changeable::WhenIdle,"auto");
    section->Add_int("mt32.rate",Property::Changeable::WhenIdle,48000);
    section->Add_int("mt32.partials",Property::Changeable::WhenIdle,32);
    section->Add_int("mt32.analog",Property::Changeable::WhenIdle,2);
    section->Add_int("mt32.src.quality",Property::Changeable::WhenIdle,2);
    section->Add_int("mt32.dac",Property::Changeable::WhenIdle,0);
    section->Add_int("mt32.output.gain",Property::Changeable::WhenIdle,100);
    section->Add_int("mt32.reverb.output.gain",Property::Changeable::WhenIdle,100);
    section->Add_bool("mt32.reverse.stereo",Property::Changeable::WhenIdle,false);
    section->Add_bool("mt32.niceampramp",Property::Changeable::WhenIdle,true);
}
