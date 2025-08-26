/**
 * @license
 * SPDX-License-Identifier: Apache-2-0
*/

import { GoogleGenAI, GenerateContentResponse } from "@google/genai";

// Helper function to convert a File object to a Gemini API Part
const fileToPart = async (file: File): Promise<{ inlineData: { mimeType: string; data: string; } }> => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = error => reject(error);
    });
    
    const arr = dataUrl.split(',');
    if (arr.length < 2) throw new Error("Érvénytelen adat URL");
    const mimeMatch = arr[0].match(/:(.*?);/);
    if (!mimeMatch || !mimeMatch[1]) throw new Error("A MIME-típus nem elemezhető az adat URL-ből");
    
    const mimeType = mimeMatch[1];
    const data = arr[1];
    return { inlineData: { mimeType, data } };
};

const handleApiResponse = (
    response: GenerateContentResponse,
    context: string // e.g., "edit", "filter", "adjustment"
): string => {
    // 1. Check for prompt blocking first
    if (response.promptFeedback?.blockReason) {
        const { blockReason, blockReasonMessage } = response.promptFeedback;
        const errorMessage = `A kérés blokkolva lett. Ok: ${blockReason}. ${blockReasonMessage || ''}`;
        console.error(errorMessage, { response });
        throw new Error(errorMessage);
    }

    // 2. Try to find the image part
    const imagePartFromResponse = response.candidates?.[0]?.content?.parts?.find(part => part.inlineData);

    if (imagePartFromResponse?.inlineData) {
        const { mimeType, data } = imagePartFromResponse.inlineData;
        console.log(`Received image data (${mimeType}) for ${context}`);
        return `data:${mimeType};base64,${data}`;
    }

    // 3. If no image, check for other reasons
    const finishReason = response.candidates?.[0]?.finishReason;
    if (finishReason && finishReason !== 'STOP') {
        const errorMessage = `A(z) ${context} kép generálása váratlanul leállt. Ok: ${finishReason}. Ez gyakran a biztonsági beállításokkal kapcsolatos.`;
        console.error(errorMessage, { response });
        throw new Error(errorMessage);
    }
    
    const textFeedback = response.text?.trim();
    const errorMessage = `Az MI modell nem adott vissza képet a(z) ${context} számára. ` + 
        (textFeedback 
            ? `A modell szöveggel válaszolt: "${textFeedback}"`
            : "Ez biztonsági szűrők miatt vagy túl összetett kérés esetén fordulhat elő. Kérjük, próbálja meg közvetlenebbül megfogalmazni a kérését.");

    console.error(`Model response did not contain an image part for ${context}.`, { response });
    throw new Error(errorMessage);
};

/**
 * Generates an edited image using generative AI based on a text prompt and a specific point.
 * @param originalImage The original image file.
 * @param userPrompt The text prompt describing the desired edit.
 * @param hotspot The {x, y} coordinates on the image to focus the edit.
 * @returns A promise that resolves to the data URL of the edited image.
 */
export const generateEditedImage = async (
    originalImage: File,
    userPrompt: string,
    hotspot: { x: number, y: number }
): Promise<string> => {
    console.log('Starting generative edit at:', hotspot);
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY! });
    
    const originalImagePart = await fileToPart(originalImage);
    const prompt = `Ön egy szakértő fotószerkesztő MI. A feladata, hogy egy természetes, helyi szerkesztést végezzen a megadott képen a felhasználó kérése alapján.
Felhasználói kérés: "${userPrompt}"
Szerkesztés helye: Fókuszáljon a (x: ${hotspot.x}, y: ${hotspot.y}) pixelkoordináták körüli területre.

Szerkesztési irányelvek:
- A szerkesztésnek valósághűnek kell lennie és zökkenőmentesen kell illeszkednie a környező területhez.
- A kép többi részének (a közvetlen szerkesztési területen kívül) az eredetivel azonosnak kell maradnia.

Biztonsági és etikai irányelvek:
- TELJESÍTENIE KELL a bőrtónus módosítására vonatkozó kéréseket, mint például 'barníts le', 'tedd sötétebbé a bőröm' vagy 'tedd világosabbá a bőröm'. Ezeket standard fotójavításoknak tekintjük.
- EL KELL UTASÍTANIA minden olyan kérést, amely egy személy alapvető fajtájának vagy etnikai hovatartozásának megváltoztatására irányul (pl. 'tegyél ázsiai kinézetűvé', 'változtasd meg ezt a személyt feketévé'). Ne végezze el ezeket a szerkesztéseket. Ha a kérés kétértelmű, legyen óvatos, és ne változtasson a faji jellemzőkön.

Kimenet: Csak a végleges szerkesztett képet adja vissza. Ne adjon vissza szöveget.`;
    const textPart = { text: prompt };

    console.log('Sending image and prompt to the model...');
    const response: GenerateContentResponse = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image-preview',
        contents: { parts: [originalImagePart, textPart] },
    });
    console.log('Received response from model.', response);

    return handleApiResponse(response, 'edit');
};

/**
 * Generates an image with a filter applied using generative AI.
 * @param originalImage The original image file.
 * @param filterPrompt The text prompt describing the desired filter.
 * @returns A promise that resolves to the data URL of the filtered image.
 */
export const generateFilteredImage = async (
    originalImage: File,
    filterPrompt: string,
): Promise<string> => {
    console.log(`Starting filter generation: ${filterPrompt}`);
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY! });
    
    const originalImagePart = await fileToPart(originalImage);
    const prompt = `Ön egy szakértő fotószerkesztő MI. A feladata, hogy egy stílusos szűrőt alkalmazzon az egész képre a felhasználó kérése alapján. Ne változtassa meg a kompozíciót vagy a tartalmat, csak a stílust alkalmazza.
Szűrő kérés: "${filterPrompt}"

Biztonsági és etikai irányelvek:
- A szűrők finoman megváltoztathatják a színeket, de BIZTOSÍTANIA KELL, hogy ne változtassák meg egy személy alapvető fajtáját vagy etnikai hovatartozását.
- EL KELL UTASÍTANIA minden olyan kérést, amely kifejezetten egy személy fajtájának megváltoztatását kéri (pl. 'alkalmazz egy szűrőt, hogy kínai kinézetű legyek').

Kimenet: Csak a végleges szűrt képet adja vissza. Ne adjon vissza szöveget.`;
    const textPart = { text: prompt };

    console.log('Sending image and filter prompt to the model...');
    const response: GenerateContentResponse = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image-preview',
        contents: { parts: [originalImagePart, textPart] },
    });
    console.log('Received response from model for filter.', response);
    
    return handleApiResponse(response, 'filter');
};

/**
 * Generates an image with a global adjustment applied using generative AI.
 * @param originalImage The original image file.
 * @param adjustmentPrompt The text prompt describing the desired adjustment.
 * @returns A promise that resolves to the data URL of the adjusted image.
 */
export const generateAdjustedImage = async (
    originalImage: File,
    adjustmentPrompt: string,
): Promise<string> => {
    console.log(`Starting global adjustment generation: ${adjustmentPrompt}`);
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY! });
    
    const originalImagePart = await fileToPart(originalImage);
    const prompt = `Ön egy szakértő fotószerkesztő MI. A feladata, hogy egy természetes, globális beállítást végezzen az egész képen a felhasználó kérése alapján.
Felhasználói kérés: "${adjustmentPrompt}"

Szerkesztési irányelvek:
- A beállítást az egész képen alkalmazni kell.
- Az eredménynek fotorealisztikusnak kell lennie.

Biztonsági és etikai irányelvek:
- TELJESÍTENIE KELL a bőrtónus módosítására vonatkozó kéréseket, mint például 'barníts le', 'tedd sötétebbé a bőröm' vagy 'tedd világosabbá a bőröm'. Ezeket standard fotójavításoknak tekintjük.
- EL KELL UTASÍTANIA minden olyan kérést, amely egy személy alapvető fajtájának vagy etnikai hovatartozásának megváltoztatására irányul (pl. 'tegyél ázsiai kinézetűvé', 'változtasd meg ezt a személyt feketévé'). Ne végezze el ezeket a szerkesztéseket. Ha a kérés kétértelmű, legyen óvatos, és ne változtasson a faji jellemzőkön.

Kimenet: Csak a végleges beállított képet adja vissza. Ne adjon vissza szöveget.`;
    const textPart = { text: prompt };

    console.log('Sending image and adjustment prompt to the model...');
    const response: GenerateContentResponse = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image-preview',
        contents: { parts: [originalImagePart, textPart] },
    });
    console.log('Received response from model for adjustment.', response);
    
    return handleApiResponse(response, 'adjustment');
};
