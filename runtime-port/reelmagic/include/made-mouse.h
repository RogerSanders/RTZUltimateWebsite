// Browser-only integration (not donor code). Never changes guest code/data.
#pragma once
void RTZMouseConfigure(const char* profile, bool trace);
void RTZMouseMotion(float x, float y, bool relative);
bool RTZMouseReadMotion(short& dx, short& dy);
