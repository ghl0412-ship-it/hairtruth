'use strict';
// 개발 PC의 글자색 검사에만 쓰며 사이트나 영수증 처리 코드에는 포함되지 않는다.
// 아래 luminance 함수는 tmcw/wcag-contrast 3.0.0의 index.js에서 가져왔다.
// https://github.com/tmcw/wcag-contrast · 원문 blob bd6148399cdcd319e6c75e161afa96785e0fb8bd
// 두 밝기 중 밝은 값을 먼저 놓아 글자와 배경을 바꿔도 같은 결과가 나오게 한다.
/*
BSD 2-Clause License

Copyright (c) 2017, Tom MacWright
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
function luminance(a, b) {
  const l1 = Math.max(a, b);
  const l2 = Math.min(a, b);
  return (l1 + 0.05) / (l2 + 0.05);
}

// 크롬이 알려 준 화면 색을 WCAG 2.2 기준의 밝기로 바꾼다.
// https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
function brightness(rgb){
  const [red,green,blue]=rgb.map(value=>{
    const channel=value/255;
    return channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;
  });
  return 0.2126*red+0.7152*green+0.0722*blue;
}
module.exports=(ink,paper)=>luminance(brightness(ink),brightness(paper));
