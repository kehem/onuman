<!-- components/INPUTS/UnitConverterInput.vue -->

<template>
    <div class="input-group-item">
        <label :for="inputId">
            <!-- SLOT FOR LABEL CONTENT -->
            <slot name="label" />

            <!-- SHOW ERROR SLOT IF THERE IS AN ERROR, OTHERWISE SHOW ORIGINAL INPUT SLOT -->
            <slot v-if="errorMessage" name="error" :error="errorMessage" />
            <slot v-else name="originalInput" :original="resultOriginalInputs" />
        </label>

        <!-- TEXT INPUT BOUND TO USER INPUT -->
        <input :id="inputId" class="onuman-input2" :class="{ 'red-border': errorMessage }" type="text"
            :placeholder="placeholder || 'Ex: 4ft 2in, 10sft, 5cft'" v-model="userInput"
            @input="handleInput" @change="handleChange" required />

        <!-- HELP TEXT FOR UNIT TYPES -->
        <div class="unit-help-text" v-if="showHelp">
            <small>
                <strong>Linear:</strong> mm, cm, m, in, ft, yd<br>
                <strong>Square:</strong> smm, scm, sm, sin, sft, syd <em>(or mm², cm², m², in², ft², yd²)</em><br>
                <strong>Cubic:</strong> cmm, ccm, cum, cin, cft, cyd <em>(or mm³, cm³, m³, in³, ft³, yd³)</em>
            </small>
        </div>
    </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { useUnitConverter } from '../../composables/useUnitConverter';
import { useUnitStore } from '../../stores/unitStore';

// DEFINE COMPONENT PROPERTIES
const props = defineProps<{
    modelValue: string;
    inputId: string;
    placeholder?: string;
    originalValue?: string;
    showHelp?: boolean;
    defaultUnit?: string; // Optional prop to override store unit
}>();

// DEFINE EMITTED EVENTS
const emit = defineEmits<{
    (e: 'update:modelValue', value: string): void;
    (e: 'update:originalValue', value: string): void;
}>();

// LOCAL STATE FOR USER INPUT
const userInput = ref<string>('')

// GET UNIT CONVERTER FUNCTION AND STORE
const { convertToMm } = useUnitConverter();
const unitStore = useUnitStore();

// STATE FOR ERROR MESSAGE AND ORIGINAL INPUT DISPLAY
const errorMessage = ref<string | null>(null);
const resultOriginalInputs = ref<string>('');

// A conversion triggered by this component emits modelValue + originalValue.
// Those echoes must not overwrite the text the user is typing, while a value
// coming from the parent (opening another record, preset, reset) must.
let isInternalUpdate = false;

// The value shown in the box: the text the user typed when the record has it,
// otherwise the stored millimetre value.
const externalDisplayText = () =>
    (props.originalValue || '').trim() || props.modelValue || '';

// CONVERT THE CURRENT TEXT AND PUBLISH THE RESULT
// The value is published while typing, not only on blur/change: a form submitted straight
// from the keyboard (Enter) used to send the previous - often empty - value, which made the
// server compute area/volume from 0 mm dimensions. While typing only valid measurements are
// published and no error is shown; on change the error is reported and a stale value is
// cleared so it can never be submitted.
const publish = (reportErrors: boolean) => {
    // Use provided defaultUnit prop or fall back to store's targetUnit
    const selectedUnit = props.defaultUnit || unitStore.targetUnit;

    const { result, originalInputs } = convertToMm(
        userInput.value,
        props.inputId,
        selectedUnit
    );

    if (result !== null) {
        errorMessage.value = null;
        resultOriginalInputs.value = originalInputs;
        emit('update:modelValue', result);
        emit('update:originalValue', originalInputs);
    } else if (reportErrors) {
        // CONVERSION FAILED - SHOW THE ERROR AND DROP THE PREVIOUS VALUE
        errorMessage.value = originalInputs;
        resultOriginalInputs.value = userInput.value;
        emit('update:modelValue', '');
        emit('update:originalValue', userInput.value);
    }

    isInternalUpdate = true;
    nextTick(() => { isInternalUpdate = false; });
};

const handleInput = (event?: Event) => {
    // Read the DOM value directly so the order of the v-model listener does not matter.
    const target = event?.target as HTMLInputElement | null;
    if (target && typeof target.value === 'string') userInput.value = target.value;
    publish(false);
};

const handleChange = () => publish(true);

// SYNC WITH THE PARENT WHEN A DIFFERENT RECORD/PRESET IS LOADED
watch(
    [() => props.modelValue, () => props.originalValue],
    () => {
        if (isInternalUpdate) return;
        const original = (props.originalValue || '').trim();
        userInput.value = externalDisplayText();
        resultOriginalInputs.value = original;
        errorMessage.value = null;
    },
    { immediate: true }
);
</script>