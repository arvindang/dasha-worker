/* The few libc functions Swiss Ephemeris needs in Moshier mode, plus the
 * exports the Worker calls. Trig comes from JavaScript's Math. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include "swephexp.h"
FILE *stdout, *stderr;
FILE *fopen(const char *a, const char *b) { return NULL; }
int fclose(FILE *f) { return 0; }
char *fgets(char *s, int n, FILE *f) { return NULL; }
size_t fread(void *p, size_t s, size_t n, FILE *f) { return 0; }
int fseek(FILE *f, long o, int w) { return -1; }
int fseeko(FILE *f, off_t o, int w) { return -1; }
long ftell(FILE *f) { return -1; }
off_t ftello(FILE *f) { return -1; }
void rewind(FILE *f) {}
int fflush(FILE *f) { return 0; }
int puts(const char *s) { return 0; }
int fputs(const char *s, FILE *f) { return 0; }
int printf(const char *f, ...) { return 0; }
int fprintf(FILE *o, const char *f, ...) { return 0; }
/* Only formats error text and file names here, and neither is read. */
int sprintf(char *s, const char *f, ...) { s[0] = 0; return 0; }
char *getenv(const char *s) { return NULL; }

extern unsigned char __heap_base;
static unsigned char *brk_ = &__heap_base;
void *malloc(size_t n) {
  unsigned char *p = (unsigned char*)(((size_t)brk_ + 15) & ~15ul);
  size_t end = (size_t)p + n, have = __builtin_wasm_memory_size(0) << 16;
  if (end > have && __builtin_wasm_memory_grow(0, (end - have + 65535) >> 16) == (size_t)-1) return NULL;
  brk_ = p + n;
  return p;
}
void *calloc(size_t a, size_t b) { void *p = malloc(a * b); if (p) memset(p, 0, a * b); return p; }
void *realloc(void *o, size_t n) { return NULL; }
void free(void *p) {}
size_t dash_heap_used(void) { return (size_t)brk_ - (size_t)&__heap_base; }

void *memcpy(void *d, const void *s, size_t n) { unsigned char *a = d; const unsigned char *b = s; while (n--) *a++ = *b++; return d; }
void *memmove(void *d, const void *s, size_t n) { unsigned char *a = d; const unsigned char *b = s; if (a < b) while (n--) *a++ = *b++; else { a += n; b += n; while (n--) *--a = *--b; } return d; }
void *memset(void *d, int c, size_t n) { unsigned char *a = d; while (n--) *a++ = (unsigned char)c; return d; }
int memcmp(const void *x, const void *y, size_t n) { const unsigned char *a = x, *b = y; for (; n--; a++, b++) if (*a != *b) return *a - *b; return 0; }
size_t strlen(const char *s) { const char *p = s; while (*p) p++; return p - s; }
char *strcpy(char *d, const char *s) { char *r = d; while ((*d++ = *s++)); return r; }
char *strncpy(char *d, const char *s, size_t n) { size_t i = 0; for (; i < n && s[i]; i++) d[i] = s[i]; for (; i < n; i++) d[i] = 0; return d; }
char *strcat(char *d, const char *s) { strcpy(d + strlen(d), s); return d; }
int strcmp(const char *a, const char *b) { while (*a && *a == *b) a++, b++; return (unsigned char)*a - (unsigned char)*b; }
int strncmp(const char *a, const char *b, size_t n) { for (; n; n--, a++, b++) { if (*a != *b) return (unsigned char)*a - (unsigned char)*b; if (!*a) break; } return 0; }
char *strchr(const char *s, int c) { for (;; s++) { if (*s == (char)c) return (char*)s; if (!*s) return NULL; } }
char *strrchr(const char *s, int c) { char *r = NULL; for (;; s++) { if (*s == (char)c) r = (char*)s; if (!*s) return r; } }
char *strstr(const char *h, const char *n) { size_t l = strlen(n); for (; *h; h++) if (!strncmp(h, n, l)) return (char*)h; return l ? NULL : (char*)h; }
char *strpbrk(const char *s, const char *set) { for (; *s; s++) if (strchr(set, *s)) return (char*)s; return NULL; }
char *strdup(const char *s) { char *p = malloc(strlen(s) + 1); return p ? strcpy(p, s) : NULL; }
int isdigit(int c) { return c >= '0' && c <= '9'; }
int isspace(int c) { return c == ' ' || (c >= 9 && c <= 13); }
int isalpha(int c) { return (c | 32) >= 'a' && (c | 32) <= 'z'; }
int isalnum(int c) { return isdigit(c) || isalpha(c); }
int toupper(int c) { return c >= 'a' && c <= 'z' ? c - 32 : c; }
int tolower(int c) { return c >= 'A' && c <= 'Z' ? c + 32 : c; }
int abs(int x) { return x < 0 ? -x : x; }
/* Data-file parsing only; unreachable because no file opens. */
double atof(const char *s) { __builtin_trap(); }
int atoi(const char *s) { __builtin_trap(); }
long atol(const char *s) { __builtin_trap(); }
void qsort(void *b, size_t n, size_t s, int (*c)(const void*, const void*)) { __builtin_trap(); }
void *bsearch(const void *k, const void *b, size_t n, size_t s, int (*c)(const void*, const void*)) { __builtin_trap(); }

/* --- Exports. Same calls, in the same order, as the Ruby gem makes. --- */
static double out[6];
double *dash_out(void) { return out; }
double dash_julday(int y, int m, int d, double h) { return swe_julday(y, m, d, h, SE_GREG_CAL); }
int dash_calc(double jd, int body) {
  char serr[AS_MAXCH];
  swe_set_sid_mode(SE_SIDM_LAHIRI, 0, 0);
  return swe_calc_ut(jd, body, SEFLG_SIDEREAL | SEFLG_SPEED | SEFLG_MOSEPH, out, serr);
}
double dash_ascendant_tropical(double jd, double lat, double lon) {
  double cusps[37], ascmc[10];
  swe_set_sid_mode(SE_SIDM_LAHIRI, 0, 0);
  swe_houses(jd, lat, lon, 'W', cusps, ascmc);
  return ascmc[0];
}
double dash_ayanamsa(double jd) { swe_set_sid_mode(SE_SIDM_LAHIRI, 0, 0); return swe_get_ayanamsa_ut(jd); }
