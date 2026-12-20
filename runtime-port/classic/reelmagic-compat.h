// Classic-only API boundary for the unchanged, tested ReelMagic implementation.
#pragma once
#include "dosbox.h"
#include "render.h"
#include "reelmagic.h"
extern bool RTZRM_doubleWidth, RTZRM_doubleHeight;
inline void RENDER_SetSize(Bitu w,Bitu h,Bitu bpp,float fps,double ratio) {
    RENDER_SetSize(w,h,bpp,fps,ratio,RTZRM_doubleWidth,RTZRM_doubleHeight);
}
inline void ReelMagic_RENDER_SetSize(Bitu w,Bitu h,Bitu bpp,float fps,double ratio,bool dw,bool dh) {
    RTZRM_doubleWidth = dw; RTZRM_doubleHeight = dh;
    ReelMagic_RENDER_SetSize(w,h,bpp,fps,ratio);
}
// Classic initializes this section after its DOS/drive sections and has no
// subsequent VM kernel reset. X instead registers a deferred DOS-ready event.
enum { VM_EVENT_DOS_INIT_SHELL_READY = 0 };
typedef void (*AddVMEventFunctionFuncPair)(Section *);
inline void AddVMEventFunction(int, AddVMEventFunctionFuncPair init) { init(0); }
